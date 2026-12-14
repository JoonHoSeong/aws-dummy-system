-- Enable pgvector and Apache AGE
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS age;

LOAD 'age';
SET search_path = ag_catalog, "$user", public;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM ag_catalog.ag_graph WHERE name = 'bio_graph') THEN
        PERFORM ag_catalog.create_graph('bio_graph');
    END IF;
END
$$;

SET search_path = public, ag_catalog;

-- Core bio entities sample table (with vector embedding)
CREATE TABLE IF NOT EXISTS public.bio_entities (
    id BIGSERIAL PRIMARY KEY,
    entity_type VARCHAR(64) NOT NULL,
    name VARCHAR(255) NOT NULL,
    metadata JSONB DEFAULT '{}'::jsonb,
    embedding vector(1536),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- GPU Batch: Job Definitions
CREATE TABLE IF NOT EXISTS public.batch_job_definitions (
    name VARCHAR(128) PRIMARY KEY,
    image VARCHAR(512) NOT NULL,
    default_command JSONB DEFAULT '[]'::jsonb,
    default_gpus INT NOT NULL DEFAULT 1,
    min_vram_mb INT NOT NULL DEFAULT 4096,
    timeout_seconds INT NOT NULL DEFAULT 3600,
    max_retries INT NOT NULL DEFAULT 0,
    env JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- GPU Batch: Jobs
CREATE TABLE IF NOT EXISTS public.batch_jobs (
    job_id VARCHAR(64) PRIMARY KEY,
    job_name VARCHAR(255) NOT NULL,
    job_definition VARCHAR(128) REFERENCES public.batch_job_definitions(name),
    image VARCHAR(512) NOT NULL,
    command JSONB DEFAULT '[]'::jsonb,
    env JSONB DEFAULT '{}'::jsonb,
    gpus INT NOT NULL DEFAULT 1,
    required_vram_mb INT NOT NULL DEFAULT 4096,
    priority INT NOT NULL DEFAULT 0,
    status VARCHAR(32) NOT NULL DEFAULT 'RUNNABLE',
    status_reason TEXT DEFAULT 'Queued in RUNNABLE state',
    assigned_gpu_id INT,
    container_id VARCHAR(128),
    exit_code INT,
    retry_count INT NOT NULL DEFAULT 0,
    max_retries INT NOT NULL DEFAULT 0,
    timeout_seconds INT NOT NULL DEFAULT 3600,
    log_s3_uri TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_batch_jobs_status_priority
    ON public.batch_jobs (status, priority DESC, created_at ASC);

-- EC2 Dummy: AMIs & Instances
CREATE TABLE IF NOT EXISTS public.ec2_amis (
    ami_id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    docker_image VARCHAR(512) NOT NULL,
    description TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.ec2_amis (ami_id, name, docker_image, description)
VALUES ('ami-bio-ubuntu2404', 'ubuntu-24.04-lts-ssh', 'bio-ec2-ubuntu:24.04', 'Default Ubuntu 24.04 LTS with OpenSSH')
ON CONFLICT (ami_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.ec2_instances (
    instance_id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) DEFAULT '',
    instance_type VARCHAR(64) NOT NULL,
    ami_id VARCHAR(64) NOT NULL,
    docker_image VARCHAR(512) NOT NULL,
    container_id VARCHAR(128),
    ssh_port INT,
    ssh_user VARCHAR(64) DEFAULT 'ubuntu',
    public_key TEXT,
    ebs_volume_path TEXT,
    state VARCHAR(32) NOT NULL DEFAULT 'running',
    vcpus FLOAT NOT NULL,
    memory_mb INT NOT NULL,
    gpus INT NOT NULL DEFAULT 0,
    tags JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Web GUI Console: Audit Logs
CREATE TABLE IF NOT EXISTS public.console_audit_logs (
    id BIGSERIAL PRIMARY KEY,
    username VARCHAR(128) NOT NULL,
    client_ip VARCHAR(64) NOT NULL,
    action VARCHAR(128) NOT NULL,
    target VARCHAR(255) DEFAULT '',
    status VARCHAR(32) NOT NULL,
    detail TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_console_audit_logs_created_at
    ON public.console_audit_logs (created_at DESC);
