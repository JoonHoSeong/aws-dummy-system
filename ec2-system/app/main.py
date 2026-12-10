import json
import os
import socket
import uuid
from typing import Dict, Optional

import docker
from docker.types import DeviceRequest
import psycopg
from psycopg.rows import dict_row
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="Local AWS EC2 Instance Manager", version="1.0.0")

PG_DSN = os.environ.get(
    "PG_DSN",
    f"postgresql://{os.environ.get('POSTGRES_USER', 'postgres')}:{os.environ.get('POSTGRES_PASSWORD', 'postgres')}@postgres:5432/{os.environ.get('POSTGRES_DB', 'bio_coscientist')}",
)
DOCKER_NETWORK = os.environ.get("EC2_DOCKER_NETWORK", "bio-infra-network")
HOST_STORAGE_ROOT = os.environ.get("EC2_HOST_VOLUMES_DIR", "/joonhoseong_nas/NAS/Tool/local-aws-dummy-system/storage/ec2-volumes")
ALLOWED_GPU_IDS = [x.strip() for x in os.environ.get("ALLOWED_GPU_IDS", "0,1").split(",") if x.strip()]

INSTANCE_TYPES = {
    "t3.micro": {"vcpus": 1.0, "memory_mb": 1024, "gpus": 0},
    "t3.medium": {"vcpus": 2.0, "memory_mb": 4096, "gpus": 0},
    "c6i.2xlarge": {"vcpus": 8.0, "memory_mb": 16384, "gpus": 0},
    "g6.xlarge": {"vcpus": 4.0, "memory_mb": 16384, "gpus": 1},
}


def get_db():
    return psycopg.connect(PG_DSN, row_factory=dict_row)


def pick_free_ssh_port(conn) -> int:
    used = {
        r["ssh_port"]
        for r in conn.execute("SELECT ssh_port FROM public.ec2_instances WHERE state != 'terminated' AND ssh_port IS NOT NULL").fetchall()
    }
    for port in range(22000, 22100):
        if port in used:
            continue
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(("127.0.0.1", port)) != 0:
                return port
    raise HTTPException(status_code=503, detail="No free SSH ports in 22000-22099")


class RunInstanceRequest(BaseModel):
    name: str = ""
    instance_type: str = "t3.micro"
    ami_id: str = "ami-bio-ubuntu2404"
    public_key: Optional[str] = None
    user_data: Optional[str] = None
    tags: Dict[str, str] = Field(default_factory=dict)


class CreateImageRequest(BaseModel):
    name: str
    description: str = ""


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"status": "healthy", "service": "ec2-api"}


@app.get("/v1/instance-types")
def list_instance_types():
    return {"instance_types": INSTANCE_TYPES}


@app.get("/v1/amis")
def list_amis():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM public.ec2_amis ORDER BY created_at DESC").fetchall()
    return {"amis": rows}


@app.post("/v1/instances")
def run_instances(req: RunInstanceRequest):
    spec = INSTANCE_TYPES.get(req.instance_type)
    if not spec:
        raise HTTPException(status_code=400, detail=f"Unsupported instance_type '{req.instance_type}'")

    with get_db() as conn:
        ami = conn.execute("SELECT * FROM public.ec2_amis WHERE ami_id = %s", (req.ami_id,)).fetchone()
        if not ami:
            raise HTTPException(status_code=404, detail=f"AMI '{req.ami_id}' not found")
        ssh_port = pick_free_ssh_port(conn)

    instance_id = f"i-{uuid.uuid4().hex[:12]}"
    host_ebs_dir = os.path.join(HOST_STORAGE_ROOT, instance_id)
    local_ebs_dir = os.path.join("/ebs-volumes", instance_id)
    os.makedirs(local_ebs_dir, exist_ok=True)

    env = {"EC2_INSTANCE_ID": instance_id}
    if req.public_key:
        env["EC2_PUBLIC_KEY"] = req.public_key
    if req.user_data:
        env["EC2_USER_DATA"] = req.user_data

    device_requests = None
    if spec["gpus"] > 0:
        gpu_slice = ALLOWED_GPU_IDS[: spec["gpus"]]
        device_requests = [DeviceRequest(device_ids=gpu_slice, capabilities=[["gpu"]])]

    client = docker.from_env()
    try:
        container = client.containers.run(
            image=ami["docker_image"],
            name=f"aws-dummy-system-ec2-{instance_id}",
            hostname=req.name or instance_id,
            detach=True,
            network=DOCKER_NETWORK,
            ports={"22/tcp": ssh_port},
            nano_cpus=int(spec["vcpus"] * 1e9),
            mem_limit=f"{spec['memory_mb']}m",
            volumes={host_ebs_dir: {"bind": "/ebs", "mode": "rw"}},
            environment=env,
            device_requests=device_requests,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to launch EC2 container: {exc}")

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO public.ec2_instances
                (instance_id, name, instance_type, ami_id, docker_image, container_id,
                 ssh_port, public_key, ebs_volume_path, state, vcpus, memory_mb, gpus, tags)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'running', %s, %s, %s, %s::jsonb)
            """,
            (
                instance_id,
                req.name,
                req.instance_type,
                req.ami_id,
                ami["docker_image"],
                container.id,
                ssh_port,
                req.public_key,
                host_ebs_dir,
                spec["vcpus"],
                spec["memory_mb"],
                spec["gpus"],
                json.dumps(req.tags),
            ),
        )
        conn.commit()

    return {
        "instance_id": instance_id,
        "state": "running",
        "instance_type": req.instance_type,
        "ssh_port": ssh_port,
        "ssh_user": "ubuntu",
        "ebs_volume": host_ebs_dir,
    }


@app.get("/v1/instances")
def list_instances():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM public.ec2_instances ORDER BY created_at DESC").fetchall()
    return {"instances": rows}


@app.get("/v1/instances/{instance_id}")
def get_instance(instance_id: str):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM public.ec2_instances WHERE instance_id = %s", (instance_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Instance not found")
    return row


@app.post("/v1/instances/{instance_id}/stop")
def stop_instance(instance_id: str):
    with get_db() as conn:
        inst = conn.execute("SELECT * FROM public.ec2_instances WHERE instance_id = %s", (instance_id,)).fetchone()
        if not inst:
            raise HTTPException(status_code=404, detail="Instance not found")
        if inst["container_id"]:
            docker.from_env().containers.get(inst["container_id"]).stop(timeout=5)
        conn.execute("UPDATE public.ec2_instances SET state = 'stopped' WHERE instance_id = %s", (instance_id,))
        conn.commit()
    return {"instance_id": instance_id, "state": "stopped"}


@app.post("/v1/instances/{instance_id}/start")
def start_instance(instance_id: str):
    with get_db() as conn:
        inst = conn.execute("SELECT * FROM public.ec2_instances WHERE instance_id = %s", (instance_id,)).fetchone()
        if not inst:
            raise HTTPException(status_code=404, detail="Instance not found")
        if inst["container_id"]:
            docker.from_env().containers.get(inst["container_id"]).start()
        conn.execute("UPDATE public.ec2_instances SET state = 'running' WHERE instance_id = %s", (instance_id,))
        conn.commit()
    return {"instance_id": instance_id, "state": "running"}


@app.delete("/v1/instances/{instance_id}")
def terminate_instance(instance_id: str):
    with get_db() as conn:
        inst = conn.execute("SELECT * FROM public.ec2_instances WHERE instance_id = %s", (instance_id,)).fetchone()
        if not inst:
            raise HTTPException(status_code=404, detail="Instance not found")
        if inst["container_id"]:
            try:
                c = docker.from_env().containers.get(inst["container_id"])
                c.stop(timeout=3)
                c.remove(force=True)
            except Exception:
                pass
        conn.execute("UPDATE public.ec2_instances SET state = 'terminated' WHERE instance_id = %s", (instance_id,))
        conn.commit()
    return {"instance_id": instance_id, "state": "terminated"}


@app.post("/v1/instances/{instance_id}/create-image")
def create_image(instance_id: str, req: CreateImageRequest):
    with get_db() as conn:
        inst = conn.execute("SELECT * FROM public.ec2_instances WHERE instance_id = %s", (instance_id,)).fetchone()
        if not inst or not inst["container_id"]:
            raise HTTPException(status_code=404, detail="Instance not found")
        ami_id = f"ami-{uuid.uuid4().hex[:10]}"
        repo = "bio-ec2-ami"
        c = docker.from_env().containers.get(inst["container_id"])
        c.commit(repository=repo, tag=ami_id)
        docker_image = f"{repo}:{ami_id}"
        conn.execute(
            "INSERT INTO public.ec2_amis (ami_id, name, docker_image, description) VALUES (%s, %s, %s, %s)",
            (ami_id, req.name, docker_image, req.description),
        )
        conn.commit()
    return {"ami_id": ami_id, "name": req.name, "docker_image": docker_image}
