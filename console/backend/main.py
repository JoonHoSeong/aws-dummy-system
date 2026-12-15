import asyncio
import json
import os
import threading
from pathlib import Path
from typing import Any, Dict, Optional

import boto3
import docker
import httpx
import psutil
import pynvml
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from routers import data_services, localstack_ext
from security import (
    CONSOLE_TOTP_ENABLED,
    SESSION_COOKIE_NAME,
    SESSION_TTL_SECONDS,
    check_rate_limit,
    clear_rate_limit,
    create_session,
    delete_session,
    ensure_audit_table,
    get_client_ip,
    get_db,
    record_failed_attempt,
    require_auth,
    require_ws_auth,
    validate_managed_container,
    verify_credentials,
    write_audit_log,
)

app = FastAPI(title="AWS Dummy System Web Console", version="1.2.0")
app.include_router(localstack_ext.router)
app.include_router(data_services.router)

BATCH_API_URL = os.environ.get("BATCH_API_URL", "http://batch-api:8088")
EC2_API_URL = os.environ.get("EC2_API_URL", "http://ec2-api:8089")
MINIO_ENDPOINT = os.environ.get("S3_ENDPOINT_URL", "http://minio:9000")
MINIO_ACCESS_KEY = os.environ.get("MINIO_ROOT_USER", "minioadmin")
MINIO_SECRET_KEY = os.environ.get("MINIO_ROOT_PASSWORD", "minioadmin")
AWS_ENDPOINT_URL = os.environ.get("AWS_ENDPOINT_URL", "http://localstack:4566")
AWS_REGION = os.environ.get("AWS_DEFAULT_REGION", "ap-northeast-2")
STATIC_DIR = Path("/app/static")


@app.on_event("startup")
def on_startup():
    ensure_audit_table()


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self' 'unsafe-inline'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; "
        "connect-src 'self' ws: wss:;"
    )
    return response


def get_s3():
    return boto3.client(
        "s3",
        endpoint_url=MINIO_ENDPOINT,
        aws_access_key_id=MINIO_ACCESS_KEY,
        aws_secret_access_key=MINIO_SECRET_KEY,
        region_name=AWS_REGION,
    )


def get_aws(service: str):
    return boto3.client(
        service,
        endpoint_url=AWS_ENDPOINT_URL,
        aws_access_key_id=os.environ.get("AWS_ACCESS_KEY_ID", "test"),
        aws_secret_access_key=os.environ.get("AWS_SECRET_ACCESS_KEY", "test"),
        region_name=AWS_REGION,
    )


class LoginRequest(BaseModel):
    username: str
    password: str
    totp_code: Optional[str] = None


class S3PutRequest(BaseModel):
    bucket: str
    key: str
    content: str


class SqsSendRequest(BaseModel):
    queue_url: str
    message_body: str
    message_group_id: str = "console-group"


class SsmPutRequest(BaseModel):
    name: str
    value: str
    type: str = "String"


class SecretCreateRequest(BaseModel):
    name: str
    secret_string: str


class DynamoPutRequest(BaseModel):
    table_name: str
    item: Dict[str, Any]


@app.get("/health")
def health():
    return {"status": "healthy", "service": "console"}


@app.post("/api/auth/login")
def login(req: LoginRequest, request: Request, response: Response):
    client_ip = get_client_ip(request)
    check_rate_limit(client_ip)
    if not verify_credentials(req.username, req.password, req.totp_code):
        record_failed_attempt(client_ip)
        write_audit_log(req.username, client_ip, "AUTH_LOGIN", "console", "FAILED", "Invalid credentials or TOTP")
        raise HTTPException(status_code=401, detail="Invalid username, password, or TOTP code")

    clear_rate_limit(client_ip)
    sess = create_session(req.username, client_ip)
    is_https = request.headers.get("x-forwarded-proto", "").lower() == "https" or request.url.scheme == "https"
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=sess["token"],
        httponly=True,
        samesite="strict",
        secure=is_https,
        max_age=SESSION_TTL_SECONDS,
        path="/",
    )
    write_audit_log(req.username, client_ip, "AUTH_LOGIN", "console", "SUCCESS", "Logged in with TOTP 2FA" if CONSOLE_TOTP_ENABLED else "Logged in")
    return {"user": sess["user"], "csrf_token": sess["csrf_token"], "totp_enabled": CONSOLE_TOTP_ENABLED}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response, session: dict = Depends(require_auth)):
    client_ip = get_client_ip(request)
    delete_session(session.get("_token"))
    response.delete_cookie(SESSION_COOKIE_NAME, path="/")
    write_audit_log(session["user"], client_ip, "AUTH_LOGOUT", "console", "SUCCESS", "Session terminated")
    return {"status": "logged_out"}


@app.get("/api/auth/me")
def me(session: dict = Depends(require_auth)):
    return {
        "user": session["user"],
        "csrf_token": session["csrf_token"],
        "totp_enabled": CONSOLE_TOTP_ENABLED,
    }


@app.get("/api/connect-info")
def connect_info(request: Request, session: dict = Depends(require_auth)):
    env_host = os.environ.get("PUBLIC_HOST", "").strip()
    req_host = (request.headers.get("host") or "127.0.0.1").split(":")[0]
    host = env_host if env_host and env_host != "127.0.0.1" else req_host
    endpoints = [
        {"service": "AWS Web Console", "port": 8090, "url": f"http://{host}:8090"},
        {"service": "LocalStack (21 AWS APIs)", "port": 4566, "url": f"http://{host}:4566"},
        {"service": "MinIO S3 API", "port": 9000, "url": f"http://{host}:9000"},
        {"service": "MinIO Web Console", "port": 9001, "url": f"http://{host}:9001"},
        {"service": "PostgreSQL + AGE + pgvector", "port": 5433, "url": f"postgresql://postgres:<PASSWORD>@{host}:5433/bio_coscientist"},
        {"service": "Valkey / Redis", "port": 6379, "url": f"redis://:<PASSWORD>@{host}:6379"},
        {"service": "GPU Batch API", "port": 8088, "url": f"http://{host}:8088"},
        {"service": "EC2 Manager API", "port": 8089, "url": f"http://{host}:8089"},
        {"service": "EC2 Instance SSH", "port": "22000-22099", "url": f"ssh -p <SSH_PORT> ubuntu@{host}"},
        {"service": "OpenSearch", "port": 9200, "url": f"http://{host}:9200"},
        {"service": "Kafka (MSK)", "port": 9092, "url": f"{host}:9092"},
        {"service": "Trino (Athena)", "port": 8080, "url": f"http://{host}:8080"},
        {"service": "LiteLLM (Bedrock)", "port": 4000, "url": f"http://{host}:4000"},
        {"service": "Keycloak (Cognito)", "port": 8180, "url": f"http://{host}:8180"},
        {"service": "Airflow (MWAA)", "port": 8082, "url": f"http://{host}:8082"},
        {"service": "Grafana", "port": 3000, "url": f"http://{host}:3000"},
        {"service": "Prometheus", "port": 9090, "url": f"http://{host}:9090"},
        {"service": "Mailpit (SES UI)", "port": 8025, "url": f"http://{host}:8025"},
        {"service": "Docker Registry (ECR)", "port": 5000, "url": f"{host}:5000"},
    ]
    env_template = (
        f"INFRA_HOST_IP={host}\n"
        f"S3_ENDPOINT_URL=http://{host}:9000\n"
        f"S3_ACCESS_KEY=minioadmin\n"
        f"S3_SECRET_KEY=<MINIO_ROOT_PASSWORD>\n"
        f"DATABASE_URL=postgresql+asyncpg://postgres:<POSTGRES_PASSWORD>@{host}:5433/bio_coscientist\n"
        f"REDIS_URL=redis://:<REDIS_PASSWORD>@{host}:6379\n"
        f"AWS_ENDPOINT_URL=http://{host}:4566\n"
        f"AWS_ACCESS_KEY_ID=test\n"
        f"AWS_SECRET_ACCESS_KEY=test\n"
        f"AWS_DEFAULT_REGION=ap-northeast-2\n"
        f"BATCH_API_URL=http://{host}:8088\n"
        f"EC2_API_URL=http://{host}:8089\n"
        f"KAFKA_BOOTSTRAP_SERVERS={host}:9092\n"
    )
    boto3_snippet = (
        "import boto3\n"
        f"s3 = boto3.client('s3', endpoint_url='http://{host}:9000', aws_access_key_id='minioadmin', aws_secret_access_key='<MINIO_ROOT_PASSWORD>', region_name='ap-northeast-2')\n"
        f"sqs = boto3.client('sqs', endpoint_url='http://{host}:4566', aws_access_key_id='test', aws_secret_access_key='test', region_name='ap-northeast-2')\n"
    )
    return {
        "public_host": host,
        "endpoints": endpoints,
        "env_template": env_template,
        "boto3_snippet": boto3_snippet,
        "awscli_snippet": f"aws --endpoint-url=http://{host}:4566 sqs list-queues",
        "psql_snippet": f"psql -h {host} -p 5433 -U postgres -d bio_coscientist",
    }


@app.get("/api/overview")
def overview(session: dict = Depends(require_auth)):
    mem = psutil.virtual_memory()
    disk = psutil.disk_usage("/app")
    host = {
        "cpu_percent": psutil.cpu_percent(interval=0.1),
        "cpu_count": psutil.cpu_count(),
        "ram_total_gb": round(mem.total / (1024**3), 1),
        "ram_used_gb": round(mem.used / (1024**3), 1),
        "ram_percent": mem.percent,
        "disk_total_gb": round(disk.total / (1024**3), 1),
        "disk_free_gb": round(disk.free / (1024**3), 1),
    }

    gpus = []
    try:
        pynvml.nvmlInit()
        count = pynvml.nvmlDeviceGetCount()
        for idx in range(count):
            h = pynvml.nvmlDeviceGetHandleByIndex(idx)
            name = pynvml.nvmlDeviceGetName(h)
            if isinstance(name, bytes):
                name = name.decode("utf-8")
            m = pynvml.nvmlDeviceGetMemoryInfo(h)
            util = pynvml.nvmlDeviceGetUtilizationRates(h)
            gpus.append({
                "index": idx,
                "name": name,
                "vram_total_mb": int(m.total / (1024 * 1024)),
                "vram_used_mb": int(m.used / (1024 * 1024)),
                "vram_free_mb": int(m.free / (1024 * 1024)),
                "gpu_util": util.gpu,
            })
        pynvml.nvmlShutdown()
    except Exception as exc:
        gpus = [{"error": str(exc)}]

    containers = []
    client = docker.from_env()
    for c in client.containers.list(all=True):
        if not c.name.startswith("aws-dummy-system-"):
            continue
        health_status = c.attrs.get("State", {}).get("Health", {}).get("Status", "-")
        ports = sorted({
            f"{v[0]['HostPort']}->{k}"
            for k, v in (c.attrs.get("NetworkSettings", {}).get("Ports") or {}).items()
            if v
        })
        containers.append({
            "name": c.name,
            "image": c.image.tags[0] if c.image.tags else c.image.short_id,
            "status": c.status,
            "health": health_status,
            "ports": ports,
        })
    containers.sort(key=lambda x: x["name"])
    return {"host": host, "gpus": gpus, "containers": containers}


@app.post("/api/containers/{name}/{action}")
def control_container(name: str, action: str, request: Request, session: dict = Depends(require_auth)):
    validate_managed_container(name, allow_self_read=False)
    if action not in ("start", "stop", "restart"):
        raise HTTPException(status_code=400, detail="Unsupported action")
    client = docker.from_env()
    try:
        c = client.containers.get(name)
        getattr(c, action)()
    except docker.errors.NotFound:
        raise HTTPException(status_code=404, detail="Container not found")
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    write_audit_log(session["user"], get_client_ip(request), f"CONTAINER_{action.upper()}", name, "SUCCESS")
    return {"name": name, "action": action, "status": "ok"}


@app.get("/api/containers/{name}/logs")
def container_logs(name: str, tail: int = Query(150, ge=10, le=1000), session: dict = Depends(require_auth)):
    validate_managed_container(name, allow_self_read=True)
    client = docker.from_env()
    try:
        c = client.containers.get(name)
        logs = c.logs(tail=tail, timestamps=True).decode("utf-8", errors="replace")
        return {"name": name, "logs": logs}
    except docker.errors.NotFound:
        raise HTTPException(status_code=404, detail="Container not found")


# ---------- EC2 Proxy & WebSocket Terminal ----------
async def proxy_request(method: str, url: str, json_body: Optional[dict] = None):
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.request(method, url, json=json_body)
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=resp.text)
        return resp.json()


@app.get("/api/ec2/instances")
async def ec2_list(session: dict = Depends(require_auth)):
    return await proxy_request("GET", f"{EC2_API_URL}/v1/instances")


@app.get("/api/ec2/instance-types")
async def ec2_types(session: dict = Depends(require_auth)):
    return await proxy_request("GET", f"{EC2_API_URL}/v1/instance-types")


@app.get("/api/ec2/amis")
async def ec2_amis(session: dict = Depends(require_auth)):
    return await proxy_request("GET", f"{EC2_API_URL}/v1/amis")


@app.post("/api/ec2/instances")
async def ec2_run(body: Dict[str, Any], request: Request, session: dict = Depends(require_auth)):
    res = await proxy_request("POST", f"{EC2_API_URL}/v1/instances", body)
    write_audit_log(session["user"], get_client_ip(request), "EC2_RUN", res.get("instance_id", ""), "SUCCESS", body.get("instance_type", ""))
    return res


@app.post("/api/ec2/instances/{instance_id}/{action}")
async def ec2_action(instance_id: str, action: str, request: Request, body: Optional[Dict[str, Any]] = None, session: dict = Depends(require_auth)):
    if action not in ("stop", "start", "create-image"):
        raise HTTPException(status_code=400, detail="Unsupported EC2 action")
    res = await proxy_request("POST", f"{EC2_API_URL}/v1/instances/{instance_id}/{action}", body)
    write_audit_log(session["user"], get_client_ip(request), f"EC2_{action.upper()}", instance_id, "SUCCESS")
    return res


@app.delete("/api/ec2/instances/{instance_id}")
async def ec2_terminate(instance_id: str, request: Request, session: dict = Depends(require_auth)):
    res = await proxy_request("DELETE", f"{EC2_API_URL}/v1/instances/{instance_id}")
    write_audit_log(session["user"], get_client_ip(request), "EC2_TERMINATE", instance_id, "SUCCESS")
    return res


@app.websocket("/ws/ec2/{instance_id}/terminal")
async def ec2_terminal(websocket: WebSocket, instance_id: str):
    try:
        session = require_ws_auth(websocket)
    except HTTPException:
        await websocket.close(code=4401)
        return

    with get_db() as conn:
        inst = conn.execute(
            "SELECT * FROM public.ec2_instances WHERE instance_id = %s AND state = 'running'",
            (instance_id,),
        ).fetchone()
    if not inst:
        await websocket.close(code=4404)
        return

    await websocket.accept()
    write_audit_log(session["user"], websocket.client.host if websocket.client else "unknown", "EC2_TERMINAL_OPEN", instance_id, "SUCCESS")

    container_name = f"aws-dummy-system-ec2-{instance_id}"
    client = docker.from_env()
    try:
        container = client.containers.get(container_name)
        exec_id = client.api.exec_create(
            container.id,
            cmd=["/bin/bash"],
            stdin=True,
            tty=True,
            stdout=True,
            stderr=True,
            user="ubuntu",
        )["Id"]
        sock = client.api.exec_start(exec_id, detach=False, tty=True, socket=True)
        raw_sock = sock._sock if hasattr(sock, "_sock") else sock
    except Exception as exc:
        await websocket.send_text(f"\r\n[Terminal Error] {exc}\r\n")
        await websocket.close()
        return

    loop = asyncio.get_running_loop()
    stop_event = threading.Event()

    def reader():
        try:
            while not stop_event.is_set():
                data = raw_sock.recv(4096)
                if not data:
                    break
                asyncio.run_coroutine_threadsafe(
                    websocket.send_text(data.decode("utf-8", errors="replace")),
                    loop,
                )
        except Exception:
            pass

    t = threading.Thread(target=reader, daemon=True)
    t.start()

    try:
        while True:
            msg = await websocket.receive_text()
            raw_sock.sendall(msg.encode("utf-8"))
    except WebSocketDisconnect:
        pass
    finally:
        stop_event.set()
        try:
            raw_sock.close()
        except Exception:
            pass


# ---------- GPU Batch Proxy & MinIO Logs ----------
@app.get("/api/batch/job-definitions")
async def batch_defs(session: dict = Depends(require_auth)):
    return await proxy_request("GET", f"{BATCH_API_URL}/v1/job-definitions")


@app.post("/api/batch/job-definitions")
async def batch_def_create(body: Dict[str, Any], request: Request, session: dict = Depends(require_auth)):
    res = await proxy_request("POST", f"{BATCH_API_URL}/v1/job-definitions", body)
    write_audit_log(session["user"], get_client_ip(request), "BATCH_REGISTER_DEF", body.get("name", ""), "SUCCESS")
    return res


@app.get("/api/batch/jobs")
async def batch_jobs(status: Optional[str] = None, session: dict = Depends(require_auth)):
    url = f"{BATCH_API_URL}/v1/jobs" + (f"?status={status}" if status else "")
    return await proxy_request("GET", url)


@app.post("/api/batch/jobs")
async def batch_submit(body: Dict[str, Any], request: Request, session: dict = Depends(require_auth)):
    res = await proxy_request("POST", f"{BATCH_API_URL}/v1/jobs", body)
    write_audit_log(session["user"], get_client_ip(request), "BATCH_SUBMIT_JOB", res.get("job_id", ""), "SUCCESS", body.get("job_name", ""))
    return res


@app.post("/api/batch/jobs/{job_id}/cancel")
async def batch_cancel(job_id: str, request: Request, session: dict = Depends(require_auth)):
    res = await proxy_request("POST", f"{BATCH_API_URL}/v1/jobs/{job_id}/cancel")
    write_audit_log(session["user"], get_client_ip(request), "BATCH_CANCEL_JOB", job_id, "SUCCESS")
    return res


@app.get("/api/batch/jobs/{job_id}/logs")
def batch_job_logs(job_id: str, session: dict = Depends(require_auth)):
    s3 = get_s3()
    bucket = os.environ.get("MINIO_BUCKET_BATCH", "batch-artifacts")
    key = f"logs/{job_id}.log"
    try:
        obj = s3.get_object(Bucket=bucket, Key=key)
        return {"job_id": job_id, "logs": obj["Body"].read().decode("utf-8", errors="replace")}
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Logs not found in S3 ({key}): {exc}")


# ---------- AWS Resources (MinIO S3 + LocalStack) ----------
@app.get("/api/aws/s3/buckets")
def s3_buckets(session: dict = Depends(require_auth)):
    resp = get_s3().list_buckets()
    return {"buckets": [b["Name"] for b in resp.get("Buckets", [])]}


@app.get("/api/aws/s3/objects")
def s3_objects(bucket: str, prefix: str = "", session: dict = Depends(require_auth)):
    resp = get_s3().list_objects_v2(Bucket=bucket, Prefix=prefix, MaxKeys=200)
    items = [
        {"key": o["Key"], "size": o["Size"], "last_modified": o["LastModified"].isoformat()}
        for o in resp.get("Contents", [])
    ]
    return {"bucket": bucket, "objects": items}


@app.post("/api/aws/s3/objects")
def s3_put(req: S3PutRequest, request: Request, session: dict = Depends(require_auth)):
    get_s3().put_object(Bucket=req.bucket, Key=req.key, Body=req.content.encode("utf-8"))
    write_audit_log(session["user"], get_client_ip(request), "S3_PUT_OBJECT", f"{req.bucket}/{req.key}", "SUCCESS")
    return {"status": "uploaded", "bucket": req.bucket, "key": req.key}


@app.delete("/api/aws/s3/objects")
def s3_delete(bucket: str, key: str, request: Request, session: dict = Depends(require_auth)):
    get_s3().delete_object(Bucket=bucket, Key=key)
    write_audit_log(session["user"], get_client_ip(request), "S3_DELETE_OBJECT", f"{bucket}/{key}", "SUCCESS")
    return {"status": "deleted", "bucket": bucket, "key": key}


@app.get("/api/aws/sqs/queues")
def sqs_queues(session: dict = Depends(require_auth)):
    resp = get_aws("sqs").list_queues()
    return {"queues": resp.get("QueueUrls", [])}


@app.post("/api/aws/sqs/send")
def sqs_send(req: SqsSendRequest, request: Request, session: dict = Depends(require_auth)):
    sqs = get_aws("sqs")
    kwargs = {"QueueUrl": req.queue_url, "MessageBody": req.message_body}
    if req.queue_url.endswith(".fifo"):
        kwargs["MessageGroupId"] = req.message_group_id
        kwargs["MessageDeduplicationId"] = os.urandom(8).hex()
    res = sqs.send_message(**kwargs)
    write_audit_log(session["user"], get_client_ip(request), "SQS_SEND", req.queue_url, "SUCCESS")
    return {"message_id": res.get("MessageId")}


@app.post("/api/aws/sqs/receive")
def sqs_receive(body: Dict[str, str], session: dict = Depends(require_auth)):
    resp = get_aws("sqs").receive_message(QueueUrl=body["queue_url"], MaxNumberOfMessages=5, WaitTimeSeconds=1)
    return {"messages": resp.get("Messages", [])}


@app.get("/api/aws/ssm/parameters")
def ssm_list(session: dict = Depends(require_auth)):
    ssm = get_aws("ssm")
    desc = ssm.describe_parameters(MaxResults=50).get("Parameters", [])
    items = []
    for p in desc:
        val = ssm.get_parameter(Name=p["Name"], WithDecryption=True)["Parameter"]["Value"]
        items.append({"name": p["Name"], "type": p["Type"], "value": val})
    return {"parameters": items}


@app.post("/api/aws/ssm/parameters")
def ssm_put(req: SsmPutRequest, request: Request, session: dict = Depends(require_auth)):
    get_aws("ssm").put_parameter(Name=req.name, Value=req.value, Type=req.type, Overwrite=True)
    write_audit_log(session["user"], get_client_ip(request), "SSM_PUT", req.name, "SUCCESS")
    return {"status": "saved", "name": req.name}


@app.get("/api/aws/secrets")
def secrets_list(session: dict = Depends(require_auth)):
    sm = get_aws("secretsmanager")
    items = [{"name": s["Name"], "arn": s["ARN"]} for s in sm.list_secrets(MaxResults=50).get("SecretList", [])]
    return {"secrets": items}


@app.post("/api/aws/secrets")
def secrets_create(req: SecretCreateRequest, request: Request, session: dict = Depends(require_auth)):
    sm = get_aws("secretsmanager")
    try:
        sm.create_secret(Name=req.name, SecretString=req.secret_string)
    except sm.exceptions.ResourceExistsException:
        sm.put_secret_value(SecretId=req.name, SecretString=req.secret_string)
    write_audit_log(session["user"], get_client_ip(request), "SECRETS_PUT", req.name, "SUCCESS")
    return {"status": "saved", "name": req.name}


@app.get("/api/aws/dynamodb/tables")
def dynamo_tables(session: dict = Depends(require_auth)):
    return {"tables": get_aws("dynamodb").list_tables().get("TableNames", [])}


@app.get("/api/aws/dynamodb/items")
def dynamo_scan(table: str, session: dict = Depends(require_auth)):
    client = boto3.resource(
        "dynamodb",
        endpoint_url=AWS_ENDPOINT_URL,
        aws_access_key_id=os.environ.get("AWS_ACCESS_KEY_ID", "test"),
        aws_secret_access_key=os.environ.get("AWS_SECRET_ACCESS_KEY", "test"),
        region_name=AWS_REGION,
    )
    res = client.Table(table).scan(Limit=100)
    return {"table": table, "items": res.get("Items", [])}


@app.post("/api/aws/dynamodb/items")
def dynamo_put(req: DynamoPutRequest, request: Request, session: dict = Depends(require_auth)):
    client = boto3.resource(
        "dynamodb",
        endpoint_url=AWS_ENDPOINT_URL,
        aws_access_key_id=os.environ.get("AWS_ACCESS_KEY_ID", "test"),
        aws_secret_access_key=os.environ.get("AWS_SECRET_ACCESS_KEY", "test"),
        region_name=AWS_REGION,
    )
    client.Table(req.table_name).put_item(Item=req.item)
    write_audit_log(session["user"], get_client_ip(request), "DYNAMO_PUT", req.table_name, "SUCCESS")
    return {"status": "saved"}


@app.delete("/api/aws/dynamodb/items")
def dynamo_delete(table_name: str, pk: str, request: Request, session: dict = Depends(require_auth)):
    client = boto3.resource(
        "dynamodb",
        endpoint_url=AWS_ENDPOINT_URL,
        aws_access_key_id=os.environ.get("AWS_ACCESS_KEY_ID", "test"),
        aws_secret_access_key=os.environ.get("AWS_SECRET_ACCESS_KEY", "test"),
        region_name=AWS_REGION,
    )
    client.Table(table_name).delete_item(Key={"pk": pk})
    write_audit_log(session["user"], get_client_ip(request), "DYNAMO_DELETE", f"{table_name}/{pk}", "SUCCESS")
    return {"status": "deleted"}


@app.get("/api/audit-logs")
def get_audit_logs(limit: int = Query(100, ge=1, le=500), session: dict = Depends(require_auth)):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM public.console_audit_logs ORDER BY created_at DESC LIMIT %s",
            (limit,),
        ).fetchall()
    return {"logs": rows}


if STATIC_DIR.exists():
    assets_dir = STATIC_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")


@app.get("/{full_path:path}")
def serve_spa(full_path: str):
    if full_path.startswith("api/") or full_path.startswith("ws/"):
        raise HTTPException(status_code=404, detail="Not found")
    index_file = STATIC_DIR / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    return JSONResponse({"message": "AWS Dummy System Console API running"})
