<div align="center">

# Local AWS Dummy System (`aws-dummy-system`)

**바이오 코-사이언티스트 플랫폼 및 로컬 클라우드 개발·테스트를 위한 올인원 AWS 더미 인프라 허브**

![Version](https://img.shields.io/badge/version-v1.0.0-blue?style=for-the-badge)
![Containers](https://img.shields.io/badge/Docker%20Containers-23-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![AWS Services](https://img.shields.io/badge/AWS%20Dummy%20Services-42-FF9900?style=for-the-badge&logo=amazonwebservices&logoColor=white)
![GPU Batch](https://img.shields.io/badge/GPU%20Batch-NVML%20Queue-76B900?style=for-the-badge&logo=nvidia&logoColor=white)
![EC2 Manager](https://img.shields.io/badge/EC2%20Dummy-Ubuntu%2024.04%20SSH-E95420?style=for-the-badge&logo=ubuntu&logoColor=white)

</div>

---

## 목차 (Table of Contents)
- [1. 시스템 아키텍처](#1-시스템-아키텍처)
- [2. 웹 대시보드 바로가기](#2-웹-대시보드-바로가기)
- [3. 전체 서비스 및 포트 구성](#3-전체-서비스-및-포트-구성)
- [4. 빠른 시작 및 운영 명령어](#4-빠른-시작-및-운영-명령어)
- [5. 실전 사용 가이드 (코드 & API 예시)](#5-실전-사용-가이드-코드--api-예시)
- [6. 트러블슈팅 및 호스트 포트 정책](#6-트러블슈팅-및-호스트-포트-정책)

---

## 1. 시스템 아키텍처

![System Architecture](docs/images/architecture.png)

<details>
<summary>Mermaid 원본 아키텍처 다이어그램 보기</summary>

```mermaid
flowchart TB
    Clients["Clients & Apps (FastAPI / CLI / boto3 SDK)"]

    subgraph Core["Core Infra Hub"]
        MinIO["MinIO S3 (:9000/:9001)"]
        PG["PostgreSQL 16 + AGE + pgvector (:5433)"]
        Valkey["Valkey / Redis (:6379)"]
        LocalStack["LocalStack 3.5 — 21 AWS Services (:4566)"]
    end

    subgraph Compute["Compute Layer"]
        BatchAPI["GPU Batch Control API (:8088)"]
        BatchWorker["GPU Batch Worker (NVML GPU 0,1)"]
        EC2["EC2 Instance Manager (:8089 / SSH :22000-22099)"]
    end

    subgraph Extras["Extended AWS Dummies (15 Services)"]
        Auth["Keycloak :8180 | Traefik :8880/:8444 | CoreDNS :5353"]
        Data["OpenSearch :9200 | Kafka :9092 | Trino :8080 | LiteLLM :4000"]
        Work["Airflow :8082 | Registry :5000 | Mailpit :8025 | SFTP :2222"]
        Obs["Prometheus :9090 | Grafana :3000 | Loki :3100 | Tempo :3200"]
    end

    Clients --> Core
    Clients --> Compute
    Clients --> Extras
    BatchAPI --> PG
    BatchAPI --> LocalStack
    BatchWorker --> PG
    BatchWorker --> MinIO
    EC2 --> PG
```

</details>

- **격리된 스토리지**: 모든 영속 데이터는 현재 저장소 하위 `./storage/`에 저장됩니다 (`.gitignore` 제외).
- **무충돌 포트 정책**: 기존 호스트 서비스(`5432`, `80`, `443`, `53`)와 겹치지 않도록 `5433`, `8880`/`8444`, `5353` 포트를 사용합니다.

---

## 2. 웹 대시보드 바로가기

| 서비스 | 용도 | 접속 URL | 기본 계정 |
|---|---|---|---|
| **AWS Dummy Web Console (v1.2)** | AWS Management Console 스타일 통합 웹 GUI (42개 서비스 전체: EC2·터미널·AMI, GPU Batch, LocalStack 21종, RDS/AGE/Valkey, 확장 15종, CloudTrail 감사 로그) | `http://127.0.0.1:8090` | `.env.infra` (`CONSOLE_ADMIN_USER` + TOTP 2FA) |
| **MinIO Console** | S3 버킷/객체 관리 | `http://127.0.0.1:9001` | `.env.infra` (`MINIO_ROOT_USER`) |
| **Grafana** | 메트릭·로그·트레이싱 대시보드 | `http://127.0.0.1:3000` | `.env.infra` (`GRAFANA_ADMIN_USER`) |
| **Prometheus** | 메트릭 타겟 및 PromQL 조회 | `http://127.0.0.1:9090` | - |
| **Mailpit** | SES 발송 이메일 웹 확인 | `http://127.0.0.1:8025` | - |
| **Traefik Dashboard** | 리버스 프록시/라우팅 현황 | `http://127.0.0.1:8888` | - |
| **Keycloak** | OIDC/OAuth2 인증 관리 | `http://127.0.0.1:8180` | `.env.infra` (`KEYCLOAK_ADMIN`) |
| **Apache Airflow** | DAG 워크플로우 UI | `http://127.0.0.1:8082` | `.env.infra` (`AIRFLOW_ADMIN_USER`) |
| **Trino UI** | 분산 SQL 쿼리 현황 | `http://127.0.0.1:8080` | - |

---

## 3. 전체 서비스 및 포트 구성

### A. 코어 인프라 (`docker-compose.infra.yml`)
| 서비스 | 컨테이너 | 호스트 포트 | 대응 AWS 서비스 |
|---|---|---|---|
| **MinIO** | `aws-dummy-system-minio` | `9000` (API), `9001` (Console) | Amazon S3 |
| **PostgreSQL + AGE + pgvector** | `aws-dummy-system-postgres` | `5433` → `5432` | Amazon RDS + Neptune(그래프) + pgvector |
| **Valkey (Redis)** | `aws-dummy-system-redis` | `6379` | Amazon ElastiCache (Redis) |
| **LocalStack 3.5** | `aws-dummy-system-localstack` | `4566` | `sqs`, `sns`, `secretsmanager`, `ssm`, `iam`, `sts`, `events`, `dynamodb`, `dynamodbstreams`, `lambda`, `kms`, `logs`, `cloudwatch`, `kinesis`, `firehose`, `ses`, `apigateway`, `stepfunctions`, `cloudformation`, `s3`, `ec2` |
| **Backup Cron** (`backup` 프로파일) | `aws-dummy-system-backup` | - | AWS Backup (`pg_dump` 일일 스냅샷) |

### B. GPU Batch & EC2 컴퓨팅 (`docker-compose.batch.yml`, `docker-compose.ec2.yml`)
| 서비스 | 컨테이너 | 호스트 포트 | 핵심 기능 |
|---|---|---|---|
| **Batch Control API** | `aws-dummy-system-batch-api` | `8088` | Job Definition 등록, Job 제출/상태 조회/취소 |
| **GPU Batch Worker** | `aws-dummy-system-batch-worker` | - | `ALLOWED_GPU_IDS`(기본 `0,1`) 여유 VRAM 검사 → 부족 시 `RUNNABLE` 대기 → 자원 확보 시 실행 + MinIO 로그 업로드 |
| **EC2 Instance Manager** | `aws-dummy-system-ec2-api` | `8089`, `22000-22099` | `t3.micro`~`g6.xlarge` 타입별 CPU/RAM/GPU 제한 컨테이너 생성, SSH 키/UserData/EBS 마운트, Stop/Start/Terminate, AMI 스냅샷 |

### C. 확장 AWS 더미 15종 (`docker-compose.extras.yml`)
| 서비스 | 컨테이너 | 호스트 포트 | 대응 AWS 서비스 |
|---|---|---|---|
| **Keycloak** | `aws-dummy-system-keycloak` | `8180` | Amazon Cognito |
| **Traefik** | `aws-dummy-system-traefik` | `8880` (HTTP), `8444` (HTTPS), `8888` (UI) | ALB / WAF / CloudFront |
| **CoreDNS** | `aws-dummy-system-coredns` | `5353` (TCP/UDP) | Amazon Route 53 |
| **Docker Registry** | `aws-dummy-system-registry` | `5000` | Amazon ECR |
| **Apache Airflow** | `aws-dummy-system-airflow` | `8082` | Amazon MWAA |
| **OpenSearch** | `aws-dummy-system-opensearch` | `9200` | Amazon OpenSearch Service |
| **Apache Kafka (KRaft)** | `aws-dummy-system-kafka` | `9092` | Amazon MSK |
| **Trino** | `aws-dummy-system-trino` | `8080` | Amazon Athena / Glue |
| **LiteLLM Proxy** | `aws-dummy-system-litellm` | `4000` | Amazon Bedrock / SageMaker Proxy |
| **Mailpit** | `aws-dummy-system-mailpit` | `1025` (SMTP), `8025` (UI) | Amazon SES |
| **SFTP Server** | `aws-dummy-system-sftp` | `2222` | AWS Transfer Family |
| **Prometheus / Grafana / Loki / Tempo** | `aws-dummy-system-{prometheus,grafana,loki,tempo}` | `9090`, `3000`, `3100`, `3200` | CloudWatch + X-Ray 관측성 스택 |

---

## 4. 빠른 시작 및 운영 명령어

### 초기 설정 (최초 1회)
```bash
cp .env.infra.example .env.infra
# .env.infra 내 CHANGE_ME_* 값을 강력한 랜덤 비밀번호로 교체하세요.
chmod 600 .env.infra
ln -sf .env.infra .env

mkdir -p storage/{minio,postgres,redis,localstack,backups,ec2-volumes,opensearch,redpanda,airflow,grafana,loki,prometheus,tempo,registry}
docker build -t bio-ec2-ubuntu:24.04 ./ec2-system/base-image
```

### 스택 기동 / 중지 / 검증 (단일 통합 Compose)
```bash
# 전체 23개 서비스 한 번에 기동
docker compose up -d --build

# 통합 E2E 검증 (코어 + GPU Batch 대기/실행 + EC2 + 확장 엔드포인트 + Console)
./scripts/verify_infra.sh

# 웹 GUI 콘솔 보안 & 기능 QA 테스트
python3 tests/qa_console.py

# 전체 중지 (데이터는 ./storage/에 유지)
docker compose down
```

> **서버 재시작(재부팅) 시 자동 복구**: 호스트 `docker.service`가 부팅 시 자동 실행(`enabled`)되며, 1회성 초기화(`minio-init`)를 제외한 **모든 24개 컨테이너에 `restart: unless-stopped`**가 적용되어 서버 재부팅 후에도 자동으로 다시 기동됩니다.

### 다른 PC / Tailscale MagicDNS 원격 접속 설정
1. `.env.infra`에 `PUBLIC_HOST=<your-tailscale-magicdns-or-ip>`를 설정하면 Kafka(`:9092`) 및 콘솔의 `Connect / SDK` 모달이 해당 도메인 기준으로 자동 안내합니다.
2. Tailscale HTTPS 프록시(선택): `tailscale serve --bg --https=8445 http://127.0.0.1:8090`
3. 같은 Tailscale 계정의 다른 PC에서 `https://<your-tailscale-dns>:8445` 또는 `http://<your-tailscale-dns>:8090`으로 웹 콘솔에 접속해 상단 **Connect / SDK** 버튼으로 클라이언트 `.env`와 포트 정보를 바로 복사할 수 있습니다.

---

## 5. 실전 사용 가이드 (코드 & API 예시)

### A. GPU Batch 대기형 스케줄러 (`:8088`)

![GPU Batch Flow](docs/images/gpu-batch-flow.png)

```bash
# 1) Job Definition 등록
curl -X POST http://127.0.0.1:8088/v1/job-definitions \
  -H "Content-Type: application/json" \
  -d '{
    "name": "pytorch-gpu-job",
    "image": "nvidia/cuda:12.8.1-base-ubuntu24.04",
    "default_command": ["nvidia-smi", "-L"],
    "default_gpus": 1,
    "min_vram_mb": 4096,
    "max_retries": 1
  }'

# 2) 작업 제출 (여유 VRAM 부족 시 실패하지 않고 RUNNABLE 상태로 대기)
curl -X POST http://127.0.0.1:8088/v1/jobs \
  -H "Content-Type: application/json" \
  -d '{"job_name": "run-01", "job_definition": "pytorch-gpu-job", "priority": 10}'

# 3) 상태 및 MinIO 로그 URI 확인 / 취소
curl http://127.0.0.1:8088/v1/jobs/<job_id>
curl -X POST http://127.0.0.1:8088/v1/jobs/<job_id>/cancel
```

### B. EC2 더미 인스턴스 매니저 (`:8089`)
```bash
# 1) SSH 키 주입 + UserData로 인스턴스 생성 (t3.micro, t3.medium, c6i.2xlarge, g6.xlarge)
curl -X POST http://127.0.0.1:8089/v1/instances \
  -H "Content-Type: application/json" \
  -d '{
    "name": "bio-worker-01",
    "instance_type": "t3.medium",
    "public_key": "'"$(cat ~/.ssh/id_ed25519.pub 2>/dev/null || echo '')"'",
    "user_data": "echo ready > /ebs/status.txt"
  }'

# 2) 할당된 포트로 SSH 접속 (응답의 ssh_port 사용)
ssh -p 22000 ubuntu@127.0.0.1

# 3) AMI 스냅샷 생성 / 중지 / 재시작 / 종료
curl -X POST http://127.0.0.1:8089/v1/instances/<instance_id>/create-image \
  -H "Content-Type: application/json" -d '{"name": "custom-bio-ami"}'
curl -X POST http://127.0.0.1:8089/v1/instances/<instance_id>/stop
curl -X POST http://127.0.0.1:8089/v1/instances/<instance_id>/start
curl -X DELETE http://127.0.0.1:8089/v1/instances/<instance_id>
```

### C. Python `boto3` 연동 (MinIO S3 + LocalStack)
```python
import boto3

# MinIO (S3)
s3 = boto3.client(
    "s3",
    endpoint_url="http://127.0.0.1:9000",
    aws_access_key_id="minioadmin",
    aws_secret_access_key="<MINIO_ROOT_PASSWORD>",
    region_name="ap-northeast-2",
)
print(s3.list_buckets())

# LocalStack (SQS / Secrets Manager / DynamoDB)
sqs = boto3.client(
    "sqs",
    endpoint_url="http://127.0.0.1:4566",
    aws_access_key_id="test",
    aws_secret_access_key="test",
    region_name="ap-northeast-2",
)
print(sqs.list_queues())
```

### D. PostgreSQL (`pgvector` + `Apache AGE` Cypher)
```sql
LOAD 'age';
SET search_path = ag_catalog, "$user", public;
SELECT * FROM cypher('bio_graph', $$ MATCH (n) RETURN n LIMIT 5 $$) AS (v agtype);
```

---

## 6. 트러블슈팅 및 호스트 포트 정책

<details>
<summary>호스트 충돌 회피 및 트러블슈팅 가이드 펼치기</summary>

| 항목 | 원인 및 적용된 해결책 |
|---|---|
| **PostgreSQL 포트 (`5433`)** | 호스트의 기존 PostgreSQL(`5432`)과 충돌을 피하기 위해 `5433`으로 노출 |
| **Traefik (`8880`/`8444`) & CoreDNS (`5353`)** | 호스트의 `80`/`443`/`53` 점유를 회피하기 위해 비충돌 포트 사용 |
| **MinIO UID (`1012:1013`)** | `cgr.dev/chainguard/minio` 컨테이너의 `./storage/minio` 쓰기 권한을 위해 호스트 UID 매핑 |
| **Kafka KRaft (`aws-dummy-system-kafka`)** | NFS 환경에서 Redpanda Seastar AIO(`io_submit`) 미지원 문제를 회피하기 위해 Apache Kafka 3.9 KRaft 사용 |
| **GPU Batch (`GPU 0, 1`)** | `GPU 2`의 기존 추론 서비스 보호를 위해 `ALLOWED_GPU_IDS=0,1` 제한 |

</details>

---

## 관련 문서
- [구현 계획서](docs/IMPLEMENTATION_PLAN.md)
- [작업 로그](docs/WORK_LOG.md)
