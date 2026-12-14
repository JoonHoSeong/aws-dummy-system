import os
from typing import Any, Dict, List, Optional

import docker
import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel

from security import get_client_ip, get_db, get_redis, require_auth, write_audit_log

router = APIRouter(tags=["data-and-extended"])

OPENSEARCH_URL = os.environ.get("OPENSEARCH_URL", "http://opensearch:9200")
TRINO_URL = os.environ.get("TRINO_URL", "http://trino:8080")
LITELLM_URL = os.environ.get("LITELLM_URL", "http://litellm:4000")
MAILPIT_URL = os.environ.get("MAILPIT_URL", "http://mailpit:8025")
REGISTRY_URL = os.environ.get("REGISTRY_URL", "http://registry:5000")


def _guard_redis_key(key: str):
    if key.startswith("console:"):
        raise HTTPException(status_code=403, detail="Access to internal console:* session/ratelimit keys is forbidden")


class DbQueryRequest(BaseModel):
    query: str
    is_cypher: bool = False


class RedisSetRequest(BaseModel):
    key: str
    value: str
    ttl_seconds: Optional[int] = None


class RedisPublishRequest(BaseModel):
    channel: str
    message: str


class OpenSearchDocRequest(BaseModel):
    index: str = "bio-docs"
    doc_id: str = "doc-1"
    document: Dict[str, Any]


class OpenSearchSearchRequest(BaseModel):
    index: str = "bio-docs"
    query_text: str = "*"


class KafkaTopicRequest(BaseModel):
    topic: str
    partitions: int = 1


class KafkaProduceRequest(BaseModel):
    topic: str
    message: str


class TrinoQueryRequest(BaseModel):
    sql: str = "SELECT 1 AS ok"


class BedrockChatRequest(BaseModel):
    model: str = "bedrock/qwen4-local"
    prompt: str = "Hello, summarize your role in 1 sentence."


# ===========================================
# PostgreSQL + Apache AGE + pgvector
# ===========================================
@router.get("/api/db/summary")
def db_summary(session: dict = Depends(require_auth)):
    with get_db() as conn:
        exts = conn.execute("SELECT extname, extversion FROM pg_extension ORDER BY extname").fetchall()
        graphs = conn.execute("SELECT name, namespace FROM ag_catalog.ag_graph ORDER BY name").fetchall()
        tables = conn.execute(
            """
            SELECT relname AS table_name, n_live_tup AS est_rows
            FROM pg_stat_user_tables
            WHERE schemaname = 'public'
            ORDER BY relname
            """
        ).fetchall()
    return {"extensions": exts, "graphs": graphs, "tables": tables}


@router.post("/api/db/query")
def db_query(req: DbQueryRequest, request: Request, session: dict = Depends(require_auth)):
    with get_db() as conn:
        if req.is_cypher:
            conn.execute("LOAD 'age'")
            conn.execute('SET search_path = ag_catalog, "$user", public')
        cur = conn.execute(req.query)
        rows = []
        columns = []
        if cur.description:
            columns = [d.name for d in cur.description]
            raw_rows = cur.fetchmany(200)
            rows = [{k: str(v) if not isinstance(v, (int, float, bool, type(None))) else v for k, v in r.items()} for r in raw_rows]
        conn.commit()
    write_audit_log(session["user"], get_client_ip(request), "DB_QUERY", "cypher" if req.is_cypher else "sql", "SUCCESS", req.query[:120])
    return {"columns": columns, "rows": rows, "rowcount": cur.rowcount}


@router.post("/api/db/backup")
def db_backup(request: Request, session: dict = Depends(require_auth)):
    client = docker.from_env()
    try:
        c = client.containers.get("aws-dummy-system-backup")
        c.exec_run("/backup.sh", detach=True)
    except docker.errors.NotFound:
        raise HTTPException(status_code=404, detail="Backup container not found")
    write_audit_log(session["user"], get_client_ip(request), "DB_MANUAL_BACKUP", "aws-dummy-system-postgres", "SUCCESS")
    return {"status": "started", "output": "PostgreSQL backup started in background (/backups)"}


# ===========================================
# Valkey / Redis (Protected from console:* keys)
# ===========================================
@router.get("/api/redis/info")
def redis_info(pattern: str = "*", session: dict = Depends(require_auth)):
    _guard_redis_key(pattern)
    r = get_redis()
    info = r.info()
    keys_out = []
    for k in r.scan_iter(match=pattern, count=100):
        if k.startswith("console:"):
            continue
        ktype = r.type(k)
        val = r.get(k) if ktype == "string" else f"<{ktype}>"
        keys_out.append({"key": k, "type": ktype, "ttl": r.ttl(k), "value": val})
        if len(keys_out) >= 100:
            break
    return {
        "used_memory_human": info.get("used_memory_human", "-"),
        "connected_clients": info.get("connected_clients", 0),
        "dbsize": r.dbsize(),
        "keys": keys_out,
    }


@router.post("/api/redis/set")
def redis_set(req: RedisSetRequest, request: Request, session: dict = Depends(require_auth)):
    _guard_redis_key(req.key)
    r = get_redis()
    if req.ttl_seconds:
        r.setex(req.key, req.ttl_seconds, req.value)
    else:
        r.set(req.key, req.value)
    write_audit_log(session["user"], get_client_ip(request), "REDIS_SET", req.key, "SUCCESS")
    return {"status": "saved", "key": req.key}


@router.delete("/api/redis/key")
def redis_delete(key: str, request: Request, session: dict = Depends(require_auth)):
    _guard_redis_key(key)
    get_redis().delete(key)
    write_audit_log(session["user"], get_client_ip(request), "REDIS_DELETE", key, "SUCCESS")
    return {"status": "deleted", "key": key}


@router.post("/api/redis/publish")
def redis_publish(req: RedisPublishRequest, request: Request, session: dict = Depends(require_auth)):
    _guard_redis_key(req.channel)
    receivers = get_redis().publish(req.channel, req.message)
    write_audit_log(session["user"], get_client_ip(request), "REDIS_PUBLISH", req.channel, "SUCCESS")
    return {"receivers": receivers}


# ===========================================
# Extended Cloud Services (ECR, OpenSearch, Kafka, Trino, Bedrock, Mailpit)
# ===========================================
@router.get("/api/ext/ecr/repositories")
async def ecr_repos(session: dict = Depends(require_auth)):
    async with httpx.AsyncClient(timeout=10.0) as client:
        cat = (await client.get(f"{REGISTRY_URL}/v2/_catalog")).json()
        repos = []
        for repo in cat.get("repositories", []):
            tags_r = await client.get(f"{REGISTRY_URL}/v2/{repo}/tags/list")
            tags = tags_r.json().get("tags") or [] if tags_r.status_code == 200 else []
            repos.append({"name": repo, "tags": tags})
        return {"repositories": repos}


@router.get("/api/ext/opensearch/summary")
async def os_summary(session: dict = Depends(require_auth)):
    async with httpx.AsyncClient(timeout=10.0) as client:
        health = (await client.get(f"{OPENSEARCH_URL}/_cluster/health")).json()
        indices = (await client.get(f"{OPENSEARCH_URL}/_cat/indices?format=json")).json()
        return {"health": health, "indices": indices}


@router.post("/api/ext/opensearch/index-doc")
async def os_index_doc(req: OpenSearchDocRequest, request: Request, session: dict = Depends(require_auth)):
    async with httpx.AsyncClient(timeout=10.0) as client:
        r = await client.put(f"{OPENSEARCH_URL}/{req.index}/_doc/{req.doc_id}?refresh=true", json=req.document)
        write_audit_log(session["user"], get_client_ip(request), "OPENSEARCH_INDEX", f"{req.index}/{req.doc_id}", "SUCCESS")
        return r.json()


@router.post("/api/ext/opensearch/search")
async def os_search(req: OpenSearchSearchRequest, session: dict = Depends(require_auth)):
    body = {"query": {"query_string": {"query": req.query_text}}}
    async with httpx.AsyncClient(timeout=10.0) as client:
        r = await client.post(f"{OPENSEARCH_URL}/{req.index}/_search", json=body)
        return r.json()


@router.get("/api/ext/kafka/topics")
def kafka_topics(session: dict = Depends(require_auth)):
    client = docker.from_env()
    c = client.containers.get("aws-dummy-system-kafka")
    res = c.exec_run("/opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list")
    topics = [t.strip() for t in res.output.decode("utf-8", errors="replace").splitlines() if t.strip()]
    return {"topics": topics}


@router.post("/api/ext/kafka/topics")
def kafka_create_topic(req: KafkaTopicRequest, request: Request, session: dict = Depends(require_auth)):
    client = docker.from_env()
    c = client.containers.get("aws-dummy-system-kafka")
    cmd = f"/opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --create --if-not-exists --topic {req.topic} --partitions {req.partitions} --replication-factor 1"
    res = c.exec_run(cmd)
    if res.exit_code != 0:
        raise HTTPException(status_code=500, detail=res.output.decode("utf-8", errors="replace"))
    write_audit_log(session["user"], get_client_ip(request), "KAFKA_CREATE_TOPIC", req.topic, "SUCCESS")
    return {"status": "created", "topic": req.topic}


@router.post("/api/ext/kafka/produce")
def kafka_produce(req: KafkaProduceRequest, request: Request, session: dict = Depends(require_auth)):
    client = docker.from_env()
    c = client.containers.get("aws-dummy-system-kafka")
    safe_msg = req.message.replace("'", "'\\''")
    cmd = ["sh", "-c", f"printf '%s\\n' '{safe_msg}' | /opt/kafka/bin/kafka-console-producer.sh --bootstrap-server localhost:9092 --topic {req.topic}"]
    res = c.exec_run(cmd)
    if res.exit_code != 0:
        raise HTTPException(status_code=500, detail=res.output.decode("utf-8", errors="replace"))
    write_audit_log(session["user"], get_client_ip(request), "KAFKA_PRODUCE", req.topic, "SUCCESS")
    return {"status": "produced", "topic": req.topic}


@router.post("/api/ext/trino/query")
async def trino_query(req: TrinoQueryRequest, request: Request, session: dict = Depends(require_auth)):
    headers = {"X-Trino-User": session["user"]}
    columns: List[str] = []
    rows: List[List[Any]] = []
    async with httpx.AsyncClient(timeout=20.0) as client:
        r = await client.post(f"{TRINO_URL}/v1/statement", content=req.sql.encode("utf-8"), headers=headers)
        data = r.json()
        if "columns" in data:
            columns = [c["name"] for c in data["columns"]]
        rows.extend(data.get("data", []))
        while "nextUri" in data:
            r = await client.get(data["nextUri"], headers=headers)
            data = r.json()
            if not columns and "columns" in data:
                columns = [c["name"] for c in data["columns"]]
            rows.extend(data.get("data", []))
            if "error" in data:
                raise HTTPException(status_code=400, detail=str(data["error"]))
    write_audit_log(session["user"], get_client_ip(request), "TRINO_QUERY", "trino", "SUCCESS", req.sql[:120])
    return {"columns": columns, "rows": rows[:200]}


@router.get("/api/ext/bedrock/models")
async def bedrock_models(session: dict = Depends(require_auth)):
    async with httpx.AsyncClient(timeout=10.0) as client:
        r = await client.get(f"{LITELLM_URL}/v1/models", headers={"Authorization": "Bearer sk-local-dummy-litellm"})
        return r.json() if r.status_code == 200 else {"data": []}


@router.post("/api/ext/bedrock/chat")
async def bedrock_chat(req: BedrockChatRequest, request: Request, session: dict = Depends(require_auth)):
    async with httpx.AsyncClient(timeout=30.0) as client:
        r = await client.post(
            f"{LITELLM_URL}/v1/chat/completions",
            headers={"Authorization": "Bearer sk-local-dummy-litellm"},
            json={"model": req.model, "messages": [{"role": "user", "content": req.prompt}], "max_tokens": 256},
        )
        if r.status_code >= 400:
            raise HTTPException(status_code=r.status_code, detail=r.text)
        write_audit_log(session["user"], get_client_ip(request), "BEDROCK_CHAT", req.model, "SUCCESS")
        return r.json()


@router.get("/api/ext/mailpit/messages")
async def mailpit_messages(session: dict = Depends(require_auth)):
    async with httpx.AsyncClient(timeout=10.0) as client:
        r = await client.get(f"{MAILPIT_URL}/api/v1/messages")
        return r.json()


@router.get("/api/ext/mailpit/messages/{msg_id}")
async def mailpit_message_detail(msg_id: str, session: dict = Depends(require_auth)):
    async with httpx.AsyncClient(timeout=10.0) as client:
        r = await client.get(f"{MAILPIT_URL}/api/v1/message/{msg_id}")
        return r.json()


@router.get("/api/ext/services/health")
async def ext_services_health(session: dict = Depends(require_auth)):
    targets = [
        ("Keycloak (Cognito)", "http://keycloak:8080/", 8180),
        ("Traefik (ALB/WAF)", "http://traefik:8080/api/overview", 8888),
        ("Docker Registry (ECR)", f"{REGISTRY_URL}/v2/", 5000),
        ("Apache Airflow (MWAA)", "http://airflow:8080/health", 8082),
        ("OpenSearch", f"{OPENSEARCH_URL}/_cluster/health", 9200),
        ("Trino (Athena)", f"{TRINO_URL}/v1/info", 8080),
        ("LiteLLM (Bedrock)", f"{LITELLM_URL}/health/liveliness", 4000),
        ("Mailpit (SES UI)", f"{MAILPIT_URL}/", 8025),
        ("Prometheus", "http://prometheus:9090/-/ready", 9090),
        ("Grafana", "http://grafana:3000/api/health", 3000),
        ("Loki", "http://loki:3100/metrics", 3100),
        ("Tempo (X-Ray)", "http://tempo:3200/metrics", 3200),
        ("MinIO Console", "http://minio:9000/minio/health/live", 9001),
    ]
    results = []
    async with httpx.AsyncClient(timeout=3.0) as client:
        for name, url, port in targets:
            try:
                r = await client.get(url)
                ok = r.status_code < 400
            except Exception:
                ok = False
            results.append({"name": name, "port": port, "healthy": ok})
    return {"services": results}
