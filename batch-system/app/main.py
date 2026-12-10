import json
import os
import uuid
from typing import Any, Dict, List, Optional

import boto3
import docker
import psycopg
from psycopg.rows import dict_row
import redis
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="Local AWS Batch (GPU) Control Plane", version="1.0.0")

PG_DSN = os.environ.get(
    "PG_DSN",
    f"postgresql://{os.environ.get('POSTGRES_USER', 'postgres')}:{os.environ.get('POSTGRES_PASSWORD', 'postgres')}@postgres:5432/{os.environ.get('POSTGRES_DB', 'bio_coscientist')}",
)
REDIS_URL = os.environ.get("REDIS_URL", "redis://redis:6379")
AWS_ENDPOINT_URL = os.environ.get("AWS_ENDPOINT_URL", "http://localstack:4566")
AWS_REGION = os.environ.get("AWS_DEFAULT_REGION", "ap-northeast-2")


def get_db():
    return psycopg.connect(PG_DSN, row_factory=dict_row)


def get_sqs():
    return boto3.client(
        "sqs",
        endpoint_url=AWS_ENDPOINT_URL,
        aws_access_key_id=os.environ.get("AWS_ACCESS_KEY_ID", "test"),
        aws_secret_access_key=os.environ.get("AWS_SECRET_ACCESS_KEY", "test"),
        region_name=AWS_REGION,
    )


def get_redis():
    return redis.from_url(REDIS_URL, decode_responses=True)


class JobDefinitionCreate(BaseModel):
    name: str
    image: str
    default_command: List[str] = Field(default_factory=list)
    default_gpus: int = 1
    min_vram_mb: int = 4096
    timeout_seconds: int = 3600
    max_retries: int = 0
    env: Dict[str, str] = Field(default_factory=dict)


class JobSubmit(BaseModel):
    job_name: str
    job_definition: Optional[str] = None
    image: Optional[str] = None
    command: Optional[List[str]] = None
    env: Dict[str, str] = Field(default_factory=dict)
    gpus: Optional[int] = None
    required_vram_mb: Optional[int] = None
    priority: int = 0
    max_retries: Optional[int] = None
    timeout_seconds: Optional[int] = None


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"status": "healthy", "service": "batch-api"}


@app.post("/v1/job-definitions")
def register_job_definition(defn: JobDefinitionCreate):
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO public.batch_job_definitions
                (name, image, default_command, default_gpus, min_vram_mb, timeout_seconds, max_retries, env)
            VALUES (%s, %s, %s::jsonb, %s, %s, %s, %s, %s::jsonb)
            ON CONFLICT (name) DO UPDATE SET
                image = EXCLUDED.image,
                default_command = EXCLUDED.default_command,
                default_gpus = EXCLUDED.default_gpus,
                min_vram_mb = EXCLUDED.min_vram_mb,
                timeout_seconds = EXCLUDED.timeout_seconds,
                max_retries = EXCLUDED.max_retries,
                env = EXCLUDED.env
            """,
            (
                defn.name,
                defn.image,
                json.dumps(defn.default_command),
                defn.default_gpus,
                defn.min_vram_mb,
                defn.timeout_seconds,
                defn.max_retries,
                json.dumps(defn.env),
            ),
        )
        conn.commit()
    return {"status": "registered", "job_definition": defn.name}


@app.get("/v1/job-definitions")
def list_job_definitions():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM public.batch_job_definitions ORDER BY created_at DESC").fetchall()
    return {"job_definitions": rows}


@app.post("/v1/jobs")
def submit_job(req: JobSubmit):
    job_id = f"job-{uuid.uuid4().hex[:12]}"
    image = req.image
    command = req.command or []
    gpus = req.gpus if req.gpus is not None else 1
    required_vram_mb = req.required_vram_mb if req.required_vram_mb is not None else 4096
    max_retries = req.max_retries if req.max_retries is not None else 0
    timeout_seconds = req.timeout_seconds if req.timeout_seconds is not None else 3600
    merged_env: Dict[str, Any] = {}

    with get_db() as conn:
        if req.job_definition:
            defn = conn.execute(
                "SELECT * FROM public.batch_job_definitions WHERE name = %s",
                (req.job_definition,),
            ).fetchone()
            if not defn:
                raise HTTPException(status_code=404, detail=f"Job definition '{req.job_definition}' not found")
            image = image or defn["image"]
            if not command:
                command = defn["default_command"] or []
            if req.gpus is None:
                gpus = defn["default_gpus"]
            if req.required_vram_mb is None:
                required_vram_mb = defn["min_vram_mb"]
            if req.max_retries is None:
                max_retries = defn["max_retries"]
            if req.timeout_seconds is None:
                timeout_seconds = defn["timeout_seconds"]
            merged_env.update(defn["env"] or {})

        if not image:
            raise HTTPException(status_code=400, detail="Either 'image' or a valid 'job_definition' is required")

        merged_env.update(req.env)

        conn.execute(
            """
            INSERT INTO public.batch_jobs
                (job_id, job_name, job_definition, image, command, env, gpus, required_vram_mb,
                 priority, status, status_reason, max_retries, timeout_seconds)
            VALUES (%s, %s, %s, %s, %s::jsonb, %s::jsonb, %s, %s, %s, 'RUNNABLE', 'Queued in RUNNABLE state', %s, %s)
            """,
            (
                job_id,
                req.job_name,
                req.job_definition,
                image,
                json.dumps(command),
                json.dumps(merged_env),
                gpus,
                required_vram_mb,
                req.priority,
                max_retries,
                timeout_seconds,
            ),
        )
        conn.commit()

    try:
        sqs = get_sqs()
        q_url = sqs.get_queue_url(QueueName="gpu-batch-jobs.fifo")["QueueUrl"]
        sqs.send_message(
            QueueUrl=q_url,
            MessageBody=json.dumps({"job_id": job_id}),
            MessageGroupId="gpu-batch",
            MessageDeduplicationId=job_id,
        )
    except Exception:
        pass

    try:
        get_redis().publish("batch:events", json.dumps({"event": "SUBMITTED", "job_id": job_id}))
    except Exception:
        pass

    return {"job_id": job_id, "status": "RUNNABLE"}


@app.get("/v1/jobs")
def list_jobs(status: Optional[str] = None, limit: int = 50):
    with get_db() as conn:
        if status:
            rows = conn.execute(
                "SELECT * FROM public.batch_jobs WHERE status = %s ORDER BY created_at DESC LIMIT %s",
                (status, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM public.batch_jobs ORDER BY created_at DESC LIMIT %s",
                (limit,),
            ).fetchall()
    return {"jobs": rows}


@app.get("/v1/jobs/{job_id}")
def get_job(job_id: str):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM public.batch_jobs WHERE job_id = %s", (job_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Job not found")
    return row


@app.post("/v1/jobs/{job_id}/cancel")
def cancel_job(job_id: str):
    with get_db() as conn:
        job = conn.execute("SELECT * FROM public.batch_jobs WHERE job_id = %s", (job_id,)).fetchone()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")

        if job["status"] in ("SUCCEEDED", "FAILED", "CANCELLED"):
            return {"job_id": job_id, "status": job["status"], "message": "Job already terminated"}

        if job["container_id"]:
            try:
                client = docker.from_env()
                c = client.containers.get(job["container_id"])
                c.stop(timeout=5)
                c.remove(force=True)
            except Exception:
                pass

        conn.execute(
            """
            UPDATE public.batch_jobs
            SET status = 'CANCELLED', status_reason = 'Cancelled by user', finished_at = NOW()
            WHERE job_id = %s
            """,
            (job_id,),
        )
        conn.commit()
    return {"job_id": job_id, "status": "CANCELLED"}
