# Local AWS Dummy System Work Log (`v1.0.0`)

> **참고**: `.tasklog.json`의 `notion_database_id`가 `"null"`(미설정)이므로 `notion-log-work` 규칙에 따라 Notion API 전송 대신 로컬 워크로그에 동일 포맷으로 체크포인트를 기록합니다.

---

## [Commit 529e5be] `chore: initialize v1.0.0 branch, gitignore, tasklog, and implementation plan`
- **Branch**: `v1.0.0`
- **Category**: `Architecture` | **Type**: `LLM-Assisted` | **Status**: `Done`

### 1. 배경 및 목적 (Why)
로컬 서버(`gpusystem`) 환경 제약(포트 5432/80/443/53 점유, `/data` 포화, 공용 GPU 사용)을 회피하면서 코어 인프라, AWS 더미 서비스, GPU Batch, EC2 더미 시스템을 구축하기 위한 초기 저장소 및 설계 문서 구성.

### 2. 주요 변경 내역 (What)
- `.gitignore`, `.tasklog.json`, `docs/IMPLEMENTATION_PLAN.md` 생성 및 `v1.0.0` 브랜치 초기화.

### 3. 기술적/정량적 임팩트
- 모든 영속 데이터를 `./storage/`로 격리하고 호스트 포트 충돌을 사전 제거.

### 4. 다음 작업 (Next Actions)
- 코어 인프라 스택(`docker-compose.infra.yml`) 빌드 및 검증.

### 5. 참고 링크 및 연관 작업 (References)
- 없음

---

## [Commit 22588d9] `feat(infra): add core infra stack (MinIO, PostgreSQL+AGE+pgvector, Valkey, LocalStack)`
- **Branch**: `v1.0.0`
- **Category**: `Infra` | **Type**: `LLM-Assisted` | **Status**: `Done`

### 1. 배경 및 목적 (Why)
중앙 인프라 허브(S3 호환 스토리지, 관계형/벡터/그래프 DB, 캐시/PubSub, AWS API 에뮬레이터)를 호스트 충돌 없이 구축.

### 2. 주요 변경 내역 (What)
- `docker/postgres-age-pgvector/Dockerfile`: `pgvector:pg16` 기반에 `apache/age` (`PG16`) 컴파일 추가.
- `docker-compose.infra.yml`: MinIO(`cgr.dev/chainguard/minio`, UID `1012:1013`), PostgreSQL(`5433`), Valkey(`6379`), LocalStack(`4566`, 21개 서비스 모듈) 구성.
- `infra/localstack/{init-db.sql,init-aws.sh,minio/ilm.json}` 및 `scripts/backup.sh` 추가.

### 3. 기술적/정량적 임팩트
- `infra-postgres` (`vector 1.0.0`, `age 1.6.0`), `infra-redis`, `infra-localstack`, `infra-minio` 모두 정상 기동 확인.

### 4. 다음 작업 (Next Actions)
- GPU Batch 시스템(`docker-compose.batch.yml`) 빌드 및 대기/실행 검증.

### 5. 참고 링크 및 연관 작업 (References)
- 없음

---

## [Commit 899616f] `feat(batch): add GPU Batch control API and waiting-queue NVML worker`
- **Branch**: `v1.0.0`
- **Category**: `Backend` | **Type**: `LLM-Assisted` | **Status**: `Done`

### 1. 배경 및 목적 (Why)
AWS Batch와 동일하게 GPU 자원에 여유가 없을 때는 작업을 실패시키지 않고 `RUNNABLE` 상태로 대기하다가, 여유 VRAM/슬롯이 확보되면 자동 실행하는 GPU Batch 시스템 구축.

### 2. 주요 변경 내역 (What)
- `batch-system/app/main.py`: FastAPI Control Plane (`:8088`, Job Definition/Job 제출·조회·취소).
- `batch-system/worker/gpu_worker.py`: `pynvml` 기반 `GPU 0, 1` 여유 VRAM 검사, 대기 큐 스케줄러, Docker GPU 컨테이너 실행, MinIO 로그 업로드, 재시도 처리.
- `docker-compose.batch.yml`: `infra-batch-api`, `infra-batch-worker` 구성.

### 3. 기술적/정량적 임팩트
- `infra-batch-api` 헬스체크 통과 및 `infra-batch-worker` NVML 초기화(`Allowed GPUs=[0, 1]`) 확인.

### 4. 다음 작업 (Next Actions)
- EC2 더미 시스템(`docker-compose.ec2.yml`) 빌드 및 기동.

### 5. 참고 링크 및 연관 작업 (References)
- 없음

---

## [Commit c3160da] `feat(ec2): add EC2 Instance Manager API and Ubuntu 24.04 SSH base AMI`
- **Branch**: `v1.0.0`
- **Category**: `Backend` | **Type**: `LLM-Assisted` | **Status**: `Done`

### 1. 배경 및 목적 (Why)
LocalStack `ec2`의 API 에뮬레이션 외에 실제로 SSH 접속, CPU/RAM/GPU 제한, EBS 볼륨 마운트, UserData 실행 및 AMI 스냅샷이 가능한 로컬 EC2 인스턴스 관리 시스템 구축.

### 2. 주요 변경 내역 (What)
- `ec2-system/base-image/`: Ubuntu 24.04 + OpenSSH + UserData 부트스트랩 엔트리포인트(`bio-ec2-ubuntu:24.04`).
- `ec2-system/app/main.py`: FastAPI Control Plane (`:8089`, `22000-22099` SSH 포트 자동 할당, Stop/Start/Terminate/Create-Image).
- `docker-compose.ec2.yml`: `infra-ec2-api` 서비스 정의.

### 3. 기술적/정량적 임팩트
- `bio-ec2-ubuntu:24.04` 및 `bio-ec2-manager:latest` 빌드 완료, `infra-ec2-api` 헬스체크 통과.

### 4. 다음 작업 (Next Actions)
- 확장 AWS 더미 스택(`docker-compose.extras.yml`) 15개 컨테이너 기동 및 전체 통합 검증.

### 5. 참고 링크 및 연관 작업 (References)
- 없음

---

## [Commit a5f870a] `feat(extras): add 15 extended AWS dummy services (Keycloak, Traefik, CoreDNS, Airflow, OpenSearch, Kafka, Trino, LiteLLM, Mailpit, SFTP, Observability)`
- **Branch**: `v1.0.0`
- **Category**: `Infra` | **Type**: `LLM-Assisted` | **Status**: `Done`

### 1. 배경 및 목적 (Why)
LocalStack Community 미지원(Cognito, ECR, OpenSearch, MSK, Athena, Bedrock, MWAA 등) 및 전용 엔진이 필요한 AWS 서비스들을 오픈소스 컨테이너로 완전 대체.

### 2. 주요 변경 내역 (What)
- `docker-compose.extras.yml` 및 `infra/extras/` 설정 파일 작성.
- 포트 충돌 회피(Traefik `8880/8444/8888`, CoreDNS `5353`) 및 NFS 호환을 위해 MSK 대체로 Apache Kafka 3.9(KRaft) 적용.
- `scripts/verify_infra.sh` 통합 검증 스크립트 추가.

### 3. 기술적/정량적 임팩트
- 코어/배치/EC2/확장 총 23개 컨테이너 전체 기동 완료.

### 4. 다음 작업 (Next Actions)
- `./scripts/verify_infra.sh` 통합 E2E 검증 수행.

### 5. 참고 링크 및 연관 작업 (References)
- 없음

---

## [Final Verification] `test(verify): pass all core, GPU Batch, EC2, and extended AWS dummy E2E checks`
- **Branch**: `v1.0.0`
- **Category**: `Workflow` | **Type**: `LLM-Assisted` | **Status**: `Done`

### 1. 배경 및 목적 (Why)
구축된 23개 컨테이너(42개 AWS 더미 서비스/기능)의 실제 기동 상태와 E2E 동작(GPU Batch 대기/실행, EC2 라이프사이클)을 검증.

### 2. 주요 변경 내역 (What)
- `scripts/verify_infra.sh`: Airflow(`:8082/health`), LiteLLM(`:4000/health/liveliness`), Loki/Tempo(`/metrics`) 검증 보완.

### 3. 기술적/정량적 임팩트
- `./scripts/verify_infra.sh` 전체 `[OK]` 통과 (경고 0건).
- GPU Batch: `95000 MB` 요구 작업 `RUNNABLE` 대기 확인 후 취소, `1024 MB` GPU 작업 `SUCCEEDED` 및 MinIO 로그 업로드 확인.
- EC2 Dummy: `t3.micro` 인스턴스 생성(`running`) 및 종료(`terminated`) 확인.

### 4. 다음 작업 (Next Actions)
- `.tasklog.json`에 `notion_database_id` 입력 시 본 워크로그 내용을 Notion `LLM Logs`에 동기화.

### 5. 참고 링크 및 연관 작업 (References)
- 없음
