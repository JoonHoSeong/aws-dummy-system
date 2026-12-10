#!/bin/bash
set -e

BACKUP_DIR="/backups"
DATE=$(date +%Y%m%d_%H%M%S)
RETENTION_DAYS=${BACKUP_RETENTION_DAYS:-30}

echo "[$(date)] Starting PostgreSQL backup..."
pg_dump -h postgres -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" \
  --format=custom --compress=6 --no-owner --no-privileges \
  -f "${BACKUP_DIR}/postgres_${DATE}.dump"

find "${BACKUP_DIR}" -name "postgres_*.dump" -mtime +"${RETENTION_DAYS}" -delete
echo "[$(date)] Backup completed: postgres_${DATE}.dump"
