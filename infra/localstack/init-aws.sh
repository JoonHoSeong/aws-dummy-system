#!/bin/bash
set -e

echo "[LocalStack Init] Initializing AWS dummy resources..."

# SQS FIFO Queues
awslocal sqs create-queue --queue-name gpu-jobs.fifo --attributes FifoQueue=true,ContentBasedDeduplication=true || true
awslocal sqs create-queue --queue-name skill-executions.fifo --attributes FifoQueue=true,ContentBasedDeduplication=true || true
awslocal sqs create-queue --queue-name gpu-batch-dlq.fifo --attributes FifoQueue=true,ContentBasedDeduplication=true || true
awslocal sqs create-queue --queue-name gpu-batch-jobs.fifo --attributes FifoQueue=true,ContentBasedDeduplication=true || true

# SNS Topic
awslocal sns create-topic --name bio-events || true

# Secrets Manager
awslocal secretsmanager create-secret --name bio/infra/config --secret-string '{"env":"local-dummy","platform":"bio-coscientist"}' || true

# SSM Parameter Store
awslocal ssm put-parameter --name /bio/infra/minio_endpoint --value "http://minio:9000" --type String --overwrite || true
awslocal ssm put-parameter --name /bio/infra/postgres_port --value "5433" --type String --overwrite || true

# DynamoDB sample state table
awslocal dynamodb create-table \
  --table-name bio-workflow-state \
  --attribute-definitions AttributeName=pk,AttributeType=S \
  --key-schema AttributeName=pk,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST || true

echo "[LocalStack Init] Initialization complete."
