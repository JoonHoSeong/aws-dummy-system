import json
import os
import threading
import time
from typing import Dict, List

import boto3
import docker
from docker.types import DeviceRequest
import psycopg
from psycopg.rows import dict_row
import pynvml
import redis

PG_DSN = os.environ.get(
    "PG_DSN",
    f"postgresql://{os.environ.get('POSTGRES_USER', 'postgres')}:{os.environ.get('POSTGRES_PASSWORD', 'postgres')}@postgres:5432/{os.environ.get('POSTGRES_DB', 'bio_coscientist')}",
)
REDIS_URL = os.environ.get("REDIS_URL", "redis://redis:6379")
MINIO_ENDPOINT = os.environ.get("S3_ENDPOINT_URL", "http://minio:9000")
MINIO_ACCESS_KEY = os.environ.get("MINIO_ROOT_USER", "minioadmin")
MINIO_SECRET_KEY = os.environ.get("MINIO_ROOT_PASSWORD", "minioadmin")
MINIO_BUCKET_BATCH = os.environ.get("MINIO_BUCKET_BATCH", "batch-artifacts")
AWS_ENDPOINT_URL = os.environ.get("AWS_ENDPOINT_URL", "http://localstack:4566")
AWS_REGION = os.environ.get("AWS_DEFAULT_REGION", "ap-northeast-2")

ALLOWED_GPU_IDS = [int(x.strip()) for x in os.environ.get("ALLOWED_GPU_IDS", "0,1").split(",") if x.strip()]
MIN_FREE_VRAM_MB = int(os.environ.get("MIN_FREE_VRAM_MB", "8192"))
MAX_CONCURRENT_PER_GPU = int(os.environ.get("MAX_CONCURRENT_JOBS_PER_GPU", "1"))
POLL_INTERVAL_SECONDS = int(os.environ.get("BATCH_POLL_INTERVAL_SECONDS", "3"))
DOCKER_NETWORK = os.environ.get("BATCH_DOCKER_NETWORK", "bio-infra-network")

active_lock = threading.Lock()
active_per_gpu: Dict[int, int] = {gid: 0 for gid in ALLOWED_GPU_IDS}


def get_db():
    return psycopg.connect(PG_DSN, row_factory=dict_row)


def get_s3():
    return boto3.client(
        "s3",
        endpoint_url=MINIO_ENDPOINT,
        aws_access_key_id=MINIO_ACCESS_KEY,
        aws_secret_access_key=MINIO_SECRET_KEY,
        region_name=AWS_REGION,
    )


def publish_event(payload: dict):
    try:
        r = redis.from_url(REDIS_URL, decode_responses=True)
        r.publish("batch:events", json.dumps(payload))
    except Exception:
        pass


def get_available_gpus(required_vram_mb: int, count: int) -> List[int]:
    """Return allowed GPU IDs that satisfy free VRAM and concurrency limits."""
    pynvml.nvmlInit()
    candidates: List[tuple] = []
    try:
        with active_lock:
            for gid in ALLOWED_GPU_IDS:
                if active_per_gpu.get(gid, 0) >= MAX_CONCURRENT_PER_GPU:
                    continue
                handle = pynvml.nvmlDeviceGetHandleByIndex(gid)
                mem = pynvml.nvmlDeviceGetMemoryInfo(handle)
                free_mb = int(mem.free / (1024 * 1024))
                if free_mb >= required_vram_mb:
                    candidates.append((free_mb, gid))
    finally:
        pynvml.nvmlShutdown()

    candidates.sort(reverse=True)
    if len(candidates) < count:
        return []
    return [gid for _, gid in candidates[:count]]


def run_job_container(job: dict, gpu_ids: List[int]):
    job_id = job["job_id"]
    client = docker.from_env()
    container = None
    exit_code = -1
    logs_text = ""

    env = dict(job.get("env") or {})
    env.update({
        "BATCH_JOB_ID": job_id,
        "S3_ENDPOINT_URL": MINIO_ENDPOINT,
        "AWS_ENDPOINT_URL": AWS_ENDPOINT_URL,
        "AWS_DEFAULT_REGION": AWS_REGION,
    })

    try:
        container = client.containers.run(
            image=job["image"],
            command=job["command"] or None,
            environment=env,
            network=DOCKER_NETWORK,
            detach=True,
            name=f"aws-dummy-system-batch-{job_id}",
            device_requests=[DeviceRequest(device_ids=[str(g) for g in gpu_ids], capabilities=[["gpu"]])],
        )
        with get_db() as conn:
            conn.execute(
                """
                UPDATE public.batch_jobs
                SET status = 'RUNNING', container_id = %s, status_reason = %s, started_at = NOW()
                WHERE job_id = %s AND status != 'CANCELLED'
                """,
                (container.id, f"Running on GPU(s) {gpu_ids}", job_id),
            )
            conn.commit()
        publish_event({"event": "RUNNING", "job_id": job_id, "gpus": gpu_ids})

        result = container.wait(timeout=job["timeout_seconds"])
        exit_code = int(result.get("StatusCode", -1))
        logs_text = container.logs(stdout=True, stderr=True).decode("utf-8", errors="replace")

    except Exception as exc:
        logs_text += f"\n[Batch Worker Error] {exc}\n"
        if container is not None:
            try:
                logs_text = container.logs(stdout=True, stderr=True).decode("utf-8", errors="replace") + logs_text
                container.stop(timeout=3)
            except Exception:
                pass
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except Exception:
                pass
        with active_lock:
            for gid in gpu_ids:
                active_per_gpu[gid] = max(0, active_per_gpu.get(gid, 1) - 1)

    log_s3_uri = None
    try:
        key = f"logs/{job_id}.log"
        get_s3().put_object(Bucket=MINIO_BUCKET_BATCH, Key=key, Body=logs_text.encode("utf-8"))
        log_s3_uri = f"s3://{MINIO_BUCKET_BATCH}/{key}"
    except Exception as exc:
        print(f"[Batch Worker] Failed to upload logs for {job_id}: {exc}")

    with get_db() as conn:
        cur_job = conn.execute("SELECT status, retry_count, max_retries FROM public.batch_jobs WHERE job_id = %s", (job_id,)).fetchone()
        if cur_job and cur_job["status"] == "CANCELLED":
            return

        if exit_code == 0:
            conn.execute(
                """
                UPDATE public.batch_jobs
                SET status = 'SUCCEEDED', exit_code = 0, status_reason = 'Container exited with 0',
                    log_s3_uri = %s, finished_at = NOW()
                WHERE job_id = %s
                """,
                (log_s3_uri, job_id),
            )
            publish_event({"event": "SUCCEEDED", "job_id": job_id})
        elif cur_job and cur_job["retry_count"] < cur_job["max_retries"]:
            conn.execute(
                """
                UPDATE public.batch_jobs
                SET status = 'RUNNABLE', retry_count = retry_count + 1, exit_code = %s,
                    assigned_gpu_id = NULL, container_id = NULL,
                    status_reason = %s, log_s3_uri = %s
                WHERE job_id = %s
                """,
                (exit_code, f"Retrying after exit code {exit_code}", log_s3_uri, job_id),
            )
        else:
            conn.execute(
                """
                UPDATE public.batch_jobs
                SET status = 'FAILED', exit_code = %s,
                    status_reason = %s, log_s3_uri = %s, finished_at = NOW()
                WHERE job_id = %s
                """,
                (exit_code, f"Exited with code {exit_code}", log_s3_uri, job_id),
            )
            publish_event({"event": "FAILED", "job_id": job_id, "exit_code": exit_code})
        conn.commit()


def drain_sqs_notifications():
    try:
        sqs = boto3.client(
            "sqs",
            endpoint_url=AWS_ENDPOINT_URL,
            aws_access_key_id=os.environ.get("AWS_ACCESS_KEY_ID", "test"),
            aws_secret_access_key=os.environ.get("AWS_SECRET_ACCESS_KEY", "test"),
            region_name=AWS_REGION,
        )
        q_url = sqs.get_queue_url(QueueName="gpu-batch-jobs.fifo")["QueueUrl"]
        resp = sqs.receive_message(QueueUrl=q_url, MaxNumberOfMessages=10, WaitTimeSeconds=1)
        for msg in resp.get("Messages", []):
            sqs.delete_message(QueueUrl=q_url, ReceiptHandle=msg["ReceiptHandle"])
    except Exception:
        pass


def main():
    print(f"[GPU Batch Worker] Started. Allowed GPUs={ALLOWED_GPU_IDS}, MinFreeVRAM={MIN_FREE_VRAM_MB}MB")
    while True:
        try:
            drain_sqs_notifications()
            with get_db() as conn:
                runnable_jobs = conn.execute(
                    """
                    SELECT * FROM public.batch_jobs
                    WHERE status = 'RUNNABLE'
                    ORDER BY priority DESC, created_at ASC
                    LIMIT 20
                    """
                ).fetchall()

                for job in runnable_jobs:
                    req_vram = max(int(job["required_vram_mb"]), MIN_FREE_VRAM_MB)
                    req_gpus = max(1, int(job["gpus"]))
                    gpu_ids = get_available_gpus(req_vram, req_gpus)
                    if not gpu_ids:
                        conn.execute(
                            """
                            UPDATE public.batch_jobs
                            SET status_reason = %s
                            WHERE job_id = %s AND status = 'RUNNABLE'
                            """,
                            (f"Waiting for GPU capacity (need {req_vram} MB x {req_gpus} on GPUs {ALLOWED_GPU_IDS})", job["job_id"]),
                        )
                        conn.commit()
                        continue

                    with active_lock:
                        for gid in gpu_ids:
                            active_per_gpu[gid] = active_per_gpu.get(gid, 0) + 1

                    conn.execute(
                        """
                        UPDATE public.batch_jobs
                        SET status = 'STARTING', assigned_gpu_id = %s,
                            status_reason = %s
                        WHERE job_id = %s AND status = 'RUNNABLE'
                        """,
                        (gpu_ids[0], f"Allocated GPU(s) {gpu_ids}, starting container", job["job_id"]),
                    )
                    conn.commit()

                    t = threading.Thread(target=run_job_container, args=(dict(job), gpu_ids), daemon=True)
                    t.start()

        except Exception as exc:
            print(f"[GPU Batch Worker] Loop error: {exc}")

        time.sleep(POLL_INTERVAL_SECONDS)


if __name__ == "__main__":
    main()
