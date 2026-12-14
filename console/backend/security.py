import hashlib
import hmac
import json
import os
import re
import secrets
import time
from typing import Optional

import psycopg
from psycopg.rows import dict_row
import pyotp
import redis
from fastapi import Depends, HTTPException, Request, WebSocket

PG_DSN = os.environ.get(
    "PG_DSN",
    f"postgresql://{os.environ.get('POSTGRES_USER', 'postgres')}:{os.environ.get('POSTGRES_PASSWORD', 'postgres')}@postgres:5432/{os.environ.get('POSTGRES_DB', 'bio_coscientist')}",
)
REDIS_URL = os.environ.get("REDIS_URL", "redis://redis:6379")

CONSOLE_ADMIN_USER = os.environ.get("CONSOLE_ADMIN_USER", "admin")
CONSOLE_ADMIN_PASSWORD = os.environ.get("CONSOLE_ADMIN_PASSWORD", "")
CONSOLE_TOTP_ENABLED = os.environ.get("CONSOLE_TOTP_ENABLED", "true").lower() == "true"
CONSOLE_TOTP_SECRET = os.environ.get("CONSOLE_TOTP_SECRET", "")
SESSION_TTL_SECONDS = int(os.environ.get("CONSOLE_SESSION_TTL_SECONDS", "1800"))
RATE_LIMIT_MAX_ATTEMPTS = int(os.environ.get("CONSOLE_RATE_LIMIT_MAX_ATTEMPTS", "5"))
RATE_LIMIT_WINDOW_SECONDS = int(os.environ.get("CONSOLE_RATE_LIMIT_WINDOW_SECONDS", "300"))

SESSION_COOKIE_NAME = "aws_dummy_session"
CONTAINER_NAME_RE = re.compile(r"^aws-dummy-system-[a-z0-9-]+$")
SELF_CONTAINER_NAME = "aws-dummy-system-console"


def get_db():
    return psycopg.connect(PG_DSN, row_factory=dict_row)


def get_redis():
    return redis.from_url(REDIS_URL, decode_responses=True)


def ensure_audit_table():
    with get_db() as conn:
        conn.execute(
            """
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
            """
        )
        conn.commit()


def write_audit_log(
    username: str,
    client_ip: str,
    action: str,
    target: str = "",
    status: str = "SUCCESS",
    detail: str = "",
):
    try:
        with get_db() as conn:
            conn.execute(
                """
                INSERT INTO public.console_audit_logs (username, client_ip, action, target, status, detail)
                VALUES (%s, %s, %s, %s, %s, %s)
                """,
                (username, client_ip, action, target, status, detail[:1000]),
            )
            conn.commit()
    except Exception as exc:
        print(f"[Audit Log Error] {exc}")


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def check_rate_limit(client_ip: str):
    r = get_redis()
    key = f"console:ratelimit:{client_ip}"
    attempts = r.get(key)
    if attempts is not None and int(attempts) >= RATE_LIMIT_MAX_ATTEMPTS:
        ttl = r.ttl(key)
        raise HTTPException(
            status_code=429,
            detail=f"Too many failed login attempts. Try again in {max(ttl, 1)}s.",
        )


def record_failed_attempt(client_ip: str):
    r = get_redis()
    key = f"console:ratelimit:{client_ip}"
    count = r.incr(key)
    if count == 1:
        r.expire(key, RATE_LIMIT_WINDOW_SECONDS)


def clear_rate_limit(client_ip: str):
    try:
        get_redis().delete(f"console:ratelimit:{client_ip}")
    except Exception:
        pass


def verify_credentials(username: str, password: str, totp_code: Optional[str]) -> bool:
    if not CONSOLE_ADMIN_PASSWORD:
        return False
    user_ok = hmac.compare_digest(username.encode("utf-8"), CONSOLE_ADMIN_USER.encode("utf-8"))
    # Constant-time SHA-256 digest comparison
    pw_hash_input = hashlib.sha256(password.encode("utf-8")).digest()
    pw_hash_expected = hashlib.sha256(CONSOLE_ADMIN_PASSWORD.encode("utf-8")).digest()
    pw_ok = hmac.compare_digest(pw_hash_input, pw_hash_expected)
    if not (user_ok and pw_ok):
        return False

    if CONSOLE_TOTP_ENABLED:
        if not CONSOLE_TOTP_SECRET or not totp_code:
            return False
        totp = pyotp.TOTP(CONSOLE_TOTP_SECRET)
        if not totp.verify(totp_code.strip(), valid_window=1):
            return False
    return True


def create_session(username: str, client_ip: str) -> dict:
    token = secrets.token_urlsafe(32)
    csrf_token = secrets.token_urlsafe(24)
    session_data = {
        "user": username,
        "csrf_token": csrf_token,
        "ip": client_ip,
        "created_at": int(time.time()),
    }
    r = get_redis()
    r.setex(f"console:session:{token}", SESSION_TTL_SECONDS, json.dumps(session_data))
    return {"token": token, **session_data}


def get_session_by_token(token: Optional[str]) -> Optional[dict]:
    if not token:
        return None
    r = get_redis()
    raw = r.get(f"console:session:{token}")
    if not raw:
        return None
    r.expire(f"console:session:{token}", SESSION_TTL_SECONDS)
    return json.loads(raw)


def delete_session(token: Optional[str]):
    if token:
        get_redis().delete(f"console:session:{token}")


def require_auth(request: Request) -> dict:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    session = get_session_by_token(token)
    if not session:
        raise HTTPException(status_code=401, detail="Authentication required")
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        csrf_header = request.headers.get("x-csrf-token", "")
        if not csrf_header or not hmac.compare_digest(csrf_header, session["csrf_token"]):
            raise HTTPException(status_code=403, detail="Invalid or missing CSRF token")
    session["_token"] = token
    return session


def require_ws_auth(websocket: WebSocket) -> dict:
    token = websocket.cookies.get(SESSION_COOKIE_NAME)
    session = get_session_by_token(token)
    if not session:
        raise HTTPException(status_code=401, detail="Authentication required")
    return session


def validate_managed_container(name: str, allow_self_read: bool = False):
    if not CONTAINER_NAME_RE.match(name):
        raise HTTPException(status_code=403, detail=f"Container '{name}' is outside aws-dummy-system-* scope")
    if not allow_self_read and name == SELF_CONTAINER_NAME:
        raise HTTPException(status_code=403, detail="Cannot stop or restart the console container itself")
