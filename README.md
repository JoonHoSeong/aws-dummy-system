# Local AWS Dummy System (`aws-dummy-system`)

바이오 코-사이언티스트 플랫폼 및 로컬 클라우드 개발·테스트를 위한 **중앙 인프라 허브 + 42개 AWS 서비스 더미 + 대기형 GPU Batch + EC2 인스턴스 매니저** 통합 스택입니다.

---

## 1. 아키텍처 개요

```text
┌──────────────────────────────────────────────────────────────────────────┐
│                     Local AWS Dummy System (Docker)                      │
│  ┌──────────────┐ ┌───────────────────┐ ┌────────────┐ ┌──────────────┐ │
│  │ MinIO (S3)   │ │ PG16+AGE+pgvector │ │ Valkey 8   │ │ LocalStack   │ │
│  │ :9000 / 9001 │ │ :5433             │ │ :6379      │ │ :4566 (21종) │ │
│  └──────────────┘ └───────────────────┘ └────────────┘ └──────────────┘ │
│  ┌──────────────────────────┐ ┌───────────────────────────────────────┐ │
│  │ GPU Batch System (:8088) │ │ EC2 Instance Manager (:8089)          │ │
│  │ RUNNABLE 대기 + NVML GPU │ │ Ubuntu 24.04 SSH (:22000-22099) + EBS │ │
│  └──────────────────────────┘ └───────────────────────────────────────┘ │
│  ┌────────────────────────────────────────────────────────────────────┐ │
│  │ Extended AWS Dummies (15종): Keycloak, Traefik, CoreDNS, Registry, │ │
│  │ Airflow, OpenSearch, Kafka(KRaft), Trino, LiteLLM, Mailpit, SFTP,  │ │
│  │ Prometheus, Grafana, Loki, Tempo                                   │ │
│  └────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────┘
```

- 모든 영속 데이터는 현재 저장소 하위 `./storage/` 디렉터리에 격리 저장됩니다 (`.gitignore` 제외).
- 기존 호스트 서비스와의 충돌을 피하기 위해 PostgreSQL(`5433`), Traefik(`8880`/`8444`), CoreDNS(`5353`) 포트를 사용합니다.

---

## 2. 서비스 및 포트 목록

### A. 코어 인프라 (`docker-compose.infra.yml`)
| 서비스 | 컨테이너 | 호스트 포트 | 대응 AWS 서비스 |
|---|---|---|---|
| **MinIO** | `infra-minio` | `9000` (API), `9001` (Console) | Amazon S3 |
| **PostgreSQL + AGE + pgvector** | `infra-postgres` | `5433` → `5432` | Amazon RDS + Neptune + pgvector |
| **Valkey (Redis)** | `infra-redis` | `6379` | Amazon ElastiCache (Redis) |
| **LocalStack 3.5** | `infra-localstack` | `4566` | SQS, SNS, Secrets Manager, SSM, IAM, STS, EventBridge, DynamoDB/Streams, Lambda, KMS, CloudWatch Logs/Metrics, Kinesis/Firehose, SES, API Gateway, Step Functions, CloudFormation, S3, EC2 |
| **Backup Cron** (`backup` 프로파일) | `infra-backup` | - | AWS Backup (`pg_dump` 일일 백업) |

### B. GPU Batch & EC2 (`docker-compose.batch.yml`, `docker-compose.ec2.yml`)
| 서비스 | 컨테이너 | 호스트 포트 | 설명 |
|---|---|---|---|
| **Batch Control API** | `infra-batch-api` | `8088` | Job Definition 등록, Job 제출/조회/취소 |
| **GPU Batch Worker** | `infra-batch-worker` | - | `ALLOWED_GPU_IDS`(기본 `0,1`) 실시간 여유 VRAM 검사 → 부족 시 `RUNNABLE` 대기 → 자원 확보 시 실행 및 MinIO 로그 업로드 |
| **EC2 Instance Manager** | `infra-ec2-api` | `8089`, `22000-22099` | `t3.micro`~`g6.xlarge` 타입별 CPU/RAM/GPU 제한 컨테이너 생성, SSH 키/UserData/EBS 마운트, Stop/Start/Terminate, AMI 스냅샷 |

### C. 확장 AWS 더미 (`docker-compose.extras.yml`)
| 서비스 | 컨테이너 | 호스트 포트 | 대응 AWS 서비스 |
|---|---|---|---|
| **Keycloak** | `infra-keycloak` | `8180` | Amazon Cognito |
| **Traefik** | `infra-traefik` | `8880` (HTTP), `8444` (HTTPS), `8888` (UI) | ALB / WAF / CloudFront |
| **CoreDNS** | `infra-coredns` | `5353` (TCP/UDP) | Amazon Route 53 |
| **Docker Registry** | `infra-registry` | `5000` | Amazon ECR |
| **Apache Airflow** | `infra-airflow` | `8082` | Amazon MWAA |
| **OpenSearch** | `infra-opensearch` | `9200` | Amazon OpenSearch Service |
| **Apache Kafka (KRaft)** | `infra-kafka` | `9092` | Amazon MSK |
| **Trino** | `infra-trino` | `8080` | Amazon Athena / Glue |
| **LiteLLM Proxy** | `infra-litellm` | `4000` | Amazon Bedrock / SageMaker Proxy |
| **Mailpit** | `infra-mailpit` | `1025` (SMTP), `8025` (UI) | Amazon SES (이메일 확인 UI) |
| **SFTP Server** | `infra-sftp` | `2222` | AWS Transfer Family |
| **Prometheus / Grafana / Loki / Tempo** | `infra-{prometheus,grafana,loki,tempo}` | `9090`, `3000`, `3100`, `3200` | CloudWatch + X-Ray 관측성 스택 |

---

## 3. 빠른 시작 (Quick Start)

### 1) 환경 변수 및 저장소 초기화
```bash
cp .env.infra.example .env.infra
# .env.infra 내 CHANGE_ME_* 비밀번호를 강력한 랜덤 문자열로 교체하세요.
chmod 600 .env.infra

mkdir -p storage/{minio,postgres,redis,localstack,backups,ec2-volumes,opensearch,redpanda,airflow,grafana,loki,prometheus,tempo,registry}
```

### 2) EC2 기본 AMI 이미지 빌드 및 전체 스택 기동
```bash
# EC2 기본 AMI 빌드
docker build -t bio-ec2-ubuntu:24.04 ./ec2-system/base-image

# 코어 인프라 기동 (백업 포함 시 --profile backup 추가)
docker compose --env-file .env.infra -f docker-compose.infra.yml up -d --build

# GPU Batch & EC2 시스템 기동
docker compose --env-file .env.infra -f docker-compose.batch.yml up -d --build
docker compose --env-file .env.infra -f docker-compose.ec2.yml up -d --build

# 확장 AWS 더미 15종 기동
docker compose --env-file .env.infra -f docker-compose.extras.yml up -d
```

### 3) 통합 E2E 검증 실행
```bash
./scripts/verify_infra.sh
```

---

## 4. API 사용 예시

### GPU Batch 작업 제출 (`:8088`)
```bash
# 여유 VRAM(MB)이 부족하면 실패하지 않고 RUNNABLE 상태로 대기 후 자원 확보 시 실행됩니다.
curl -X POST http://127.0.0.1:8088/v1/jobs \
  -H "Content-Type: application/json" \
  -d '{
    "job_name": "gpu-smi-check",
    "image": "nvidia/cuda:12.8.1-base-ubuntu24.04",
    "command": ["nvidia-smi", "-L"],
    "gpus": 1,
    "required_vram_mb": 4096
  }'
```

### EC2 더미 인스턴스 생성 (`:8089`)
```bash
curl -X POST http://127.0.0.1:8089/v1/instances \
  -H "Content-Type: application/json" \
  -d '{
    "name": "bio-worker-01",
    "instance_type": "t3.medium",
    "user_data": "echo ready > /ebs/status.txt"
  }'
```

---

## 5. 관련 문서
- [구현 계획서](docs/IMPLEMENTATION_PLAN.md)
- [작업 로그](docs/WORK_LOG.md)
