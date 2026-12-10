# Local AWS Dummy System & GPU Batch / EC2 Platform (v1.0.0)

## 1. 아키텍처 개요

현재 서버(`gpusystem`: 256 vCPU / 2.0 TiB RAM / NVIDIA RTX PRO 6000 Blackwell 96GB x 3) 환경에 맞춰 호스트 충돌을 회피하면서 **42개 이상의 AWS 서비스/기능**을 로컬에서 에뮬레이션하는 중앙 인프라 허브입니다.

### 호스트 제약 및 적용된 설계
- **스토리지**: 모든 영속 데이터는 78TB 여유가 있는 `./storage/` 하위에 저장 (`/data` 97% 포화 및 `/` 회피).
- **PostgreSQL 포트**: 기존 `gc_pubchem_pg` 컨테이너가 `5432`를 점유 중이므로 `5433` 포트 사용.
- **HTTP/HTTPS & DNS**: `80/443` 및 `53` 점유를 피해 Traefik은 `8880/8443`, CoreDNS는 `5353` 사용.
- **GPU 할당**: 기존 vLLM 추론 서비스(`GPU 2`)와 충돌하지 않도록 Batch 워커는 `GPU 0, 1`만 사용하며, 최소 여유 VRAM 검사 후 부족 시 실패 대신 `RUNNABLE` 상태로 대기.

---

## 2. 구성 컴포넌트

### A. 코어 인프라 (`docker-compose.infra.yml`)
1. **MinIO (`:9000`, `:9001`) + `minio-init`**: Amazon S3 호환 스토리지 및 ILM 정책
2. **PostgreSQL 16 + pgvector + Apache AGE (`:5433`)**: Amazon RDS + Neptune(그래프) + 벡터 검색
3. **Valkey 8 (`:6379`)**: Amazon ElastiCache (Redis) 호환 캐시/PubSub/Stream
4. **LocalStack 3.5 (`:4566`)**: 20개 AWS 서비스 모듈 활성화 (`sqs,sns,secretsmanager,ssm,iam,sts,events,dynamodb,dynamodbstreams,lambda,kms,logs,cloudwatch,kinesis,firehose,ses,apigateway,stepfunctions,cloudformation,s3,ec2`)
5. **Backup Cron (`backup` 프로파일)**: PostgreSQL 일일 덤프 및 보관 주기 정리

### B. GPU Batch 시스템 (`docker-compose.batch.yml`)
- **`batch-api` (`:8088`)**: FastAPI Control Plane (Job Definition 등록, Job 제출/조회/취소)
- **`batch-worker`**: `RUNNABLE` 대기 큐 + `pynvml` 실시간 VRAM 검사 + Docker GPU 컨테이너 실행 + MinIO 로그 업로드 + 재시도

### C. EC2 더미 시스템 (`docker-compose.ec2.yml`)
- **`bio-ec2-ubuntu:24.04`**: Ubuntu 24.04 + OpenSSH 기반 기본 AMI 이미지
- **`ec2-api` (`:8089`, SSH `22000-22099`)**: 인스턴스 타입(`t3.micro`~`g6.xlarge`)별 CPU/RAM/GPU 제한 컨테이너 생성, SSH 키 주입, UserData 실행, EBS 볼륨 마운트, Stop/Start/Terminate, AMI 스냅샷(`create-image`)

### D. 확장 AWS 더미 (`docker-compose.extras.yml`)
- **Keycloak (`:8180`)**: Amazon Cognito
- **Traefik (`:8880`, `:8443`, `:8888`)**: ALB / WAF / CloudFront
- **CoreDNS (`:5353`)**: Amazon Route 53
- **Docker Registry (`:5000`)**: Amazon ECR
- **Apache Airflow (`:8082`)**: Amazon MWAA
- **OpenSearch (`:9200`)**: Amazon OpenSearch Service
- **Redpanda (`:9092`, `:9644`)**: Amazon MSK (Kafka)
- **Trino (`:8080`)**: Amazon Athena / Glue (MinIO S3 연동)
- **LiteLLM Proxy (`:4000`)**: Amazon Bedrock / SageMaker 프록시
- **Mailpit (`:1025`, `:8025`)**: Amazon SES SMTP + 웹 UI
- **SFTP Server (`:2222`)**: AWS Transfer Family
- **Prometheus (`:9090`) + Grafana (`:3000`) + Loki (`:3100`) + Tempo (`:3200`)**: CloudWatch + X-Ray 관측성 스택
