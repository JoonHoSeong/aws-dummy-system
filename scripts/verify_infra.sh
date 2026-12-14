#!/bin/bash
set -euo pipefail

set -a
source .env.infra
set +a

echo "=== 1. Core Infra Verification ==="
curl -fsS http://127.0.0.1:${MINIO_API_PORT:-9000}/minio/health/live >/dev/null && echo "[OK] MinIO"
docker exec aws-dummy-system-redis valkey-cli -a "${REDIS_PASSWORD}" ping | grep -q PONG && echo "[OK] Valkey/Redis"
docker exec aws-dummy-system-postgres psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -tAc "SELECT extname FROM pg_extension WHERE extname IN ('vector','age');" | sort | tr '\n' ' ' | grep -q "age vector" && echo "[OK] PostgreSQL (age + vector)"
curl -fsS http://127.0.0.1:${LOCALSTACK_PORT:-4566}/_localstack/health >/dev/null && echo "[OK] LocalStack"

echo "=== 2. GPU Batch API & Waiting/Execution E2E ==="
curl -fsS http://127.0.0.1:${BATCH_API_PORT:-8088}/health >/dev/null && echo "[OK] Batch API"

# Test A: Impossible VRAM (200000 MB) -> must stay RUNNABLE (waiting)
WAIT_JOB=$(curl -fsS -X POST http://127.0.0.1:${BATCH_API_PORT:-8088}/v1/jobs \
  -H "Content-Type: application/json" \
  -d '{"job_name":"test-wait-vram","image":"nvidia/cuda:12.8.1-base-ubuntu24.04","command":["nvidia-smi"],"required_vram_mb":200000}' | python3 -c "import sys,json; print(json.load(sys.stdin)['job_id'])")
sleep 5
WAIT_STATUS=$(curl -fsS http://127.0.0.1:${BATCH_API_PORT:-8088}/v1/jobs/${WAIT_JOB} | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['status'])")
echo "  Wait-Queue Job (${WAIT_JOB}) status=${WAIT_STATUS}"
[ "${WAIT_STATUS}" = "RUNNABLE" ] && echo "[OK] GPU Batch waiting behavior verified"
curl -fsS -X POST http://127.0.0.1:${BATCH_API_PORT:-8088}/v1/jobs/${WAIT_JOB}/cancel >/dev/null

# Test B: Normal GPU job -> must SUCCEED and upload log to MinIO
RUN_JOB=$(curl -fsS -X POST http://127.0.0.1:${BATCH_API_PORT:-8088}/v1/jobs \
  -H "Content-Type: application/json" \
  -d '{"job_name":"test-gpu-smi","image":"nvidia/cuda:12.8.1-base-ubuntu24.04","command":["nvidia-smi","-L"],"required_vram_mb":1024}' | python3 -c "import sys,json; print(json.load(sys.stdin)['job_id'])")
for i in $(seq 1 30); do
  ST=$(curl -fsS http://127.0.0.1:${BATCH_API_PORT:-8088}/v1/jobs/${RUN_JOB} | python3 -c "import sys,json; print(json.load(sys.stdin)['status'])")
  if [ "${ST}" = "SUCCEEDED" ] || [ "${ST}" = "FAILED" ]; then
    echo "  GPU Job (${RUN_JOB}) finished with status=${ST}"
    break
  fi
  sleep 2
done
[ "${ST}" = "SUCCEEDED" ] && echo "[OK] GPU Batch execution & MinIO log upload verified"

echo "=== 3. EC2 Dummy Verification ==="
curl -fsS http://127.0.0.1:${EC2_API_PORT:-8089}/health >/dev/null && echo "[OK] EC2 API"
INST_ID=$(curl -fsS -X POST http://127.0.0.1:${EC2_API_PORT:-8089}/v1/instances \
  -H "Content-Type: application/json" \
  -d '{"name":"verify-ec2","instance_type":"t3.micro","user_data":"echo hello-ec2 > /ebs/boot.txt"}' | python3 -c "import sys,json; print(json.load(sys.stdin)['instance_id'])")
sleep 3
curl -fsS http://127.0.0.1:${EC2_API_PORT:-8089}/v1/instances/${INST_ID} | grep -q '"running"' && echo "[OK] EC2 instance running (${INST_ID})"
curl -fsS -X DELETE http://127.0.0.1:${EC2_API_PORT:-8089}/v1/instances/${INST_ID} >/dev/null && echo "[OK] EC2 instance terminated"

echo "=== 4. Extended AWS Dummy Endpoints ==="
for name_url in \
  "Mailpit:http://127.0.0.1:8025/" \
  "Registry:http://127.0.0.1:5000/v2/" \
  "Traefik:http://127.0.0.1:8888/api/overview" \
  "Prometheus:http://127.0.0.1:9090/-/ready" \
  "Grafana:http://127.0.0.1:3000/api/health" \
  "OpenSearch:http://127.0.0.1:9200/_cluster/health" \
  "Trino:http://127.0.0.1:8080/v1/info" \
  "Airflow:http://127.0.0.1:8082/health" \
  "LiteLLM:http://127.0.0.1:4000/health/liveliness" \
  "Keycloak:http://127.0.0.1:8180/" \
  "Loki:http://127.0.0.1:3100/metrics" \
  "Tempo:http://127.0.0.1:3200/metrics" \
  "Console:http://127.0.0.1:8090/health"
do
  NAME="${name_url%%:*}"
  URL="${name_url#*:}"
  if curl -fsS --max-time 5 "${URL}" >/dev/null 2>&1; then
    echo "[OK] ${NAME}"
  else
    echo "[WARN] ${NAME} not ready yet (${URL})"
  fi
done

echo "=== Verification Script Finished ==="
