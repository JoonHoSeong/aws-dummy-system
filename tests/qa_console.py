#!/usr/bin/env python3
"""Comprehensive Security & Functional QA Suite for AWS Dummy System Console."""

import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from http.cookiejar import CookieJar

# Ensure pyotp, httpx, websockets are available on host or use urllib + docker exec python
BASE_URL = os.environ.get("CONSOLE_URL", "http://127.0.0.1:8090")


def load_env(path=".env.infra"):
    env = {}
    with open(path, "r") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def generate_totp(secret: str) -> str:
    # Run inside console container so host doesn't even need pyotp installed
    out = subprocess.check_output(
        [
            "docker",
            "exec",
            "aws-dummy-system-console",
            "python3",
            "-c",
            f"import pyotp; print(pyotp.TOTP('{secret}').now())",
        ],
        text=True,
    )
    return out.strip()


class Client:
    def __init__(self):
        self.cj = CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))
        self.csrf = ""

    def req(self, method: str, path: str, body=None, headers=None, include_csrf=True):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        hdrs = {"Content-Type": "application/json"}
        if include_csrf and method not in ("GET", "HEAD") and self.csrf:
            hdrs["X-CSRF-Token"] = self.csrf
        if headers:
            hdrs.update(headers)
        r = urllib.request.Request(f"{BASE_URL}{path}", data=data, headers=hdrs, method=method)
        try:
            with self.opener.open(r, timeout=20) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, dict(resp.headers), json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8")
            try:
                parsed = json.loads(raw)
            except Exception:
                parsed = {"raw": raw}
            return e.code, dict(e.headers), parsed


def main():
    env = load_env()
    admin_user = env["CONSOLE_ADMIN_USER"]
    admin_pw = env["CONSOLE_ADMIN_PASSWORD"]
    totp_secret = env["CONSOLE_TOTP_SECRET"]
    redis_pw = env["REDIS_PASSWORD"]

    def clear_rl():
        subprocess.run(
            ["docker", "exec", "aws-dummy-system-redis", "valkey-cli", "-a", redis_pw, "DEL", "console:ratelimit:127.0.0.1", "console:ratelimit:172.28.0.1", "console:ratelimit:172.18.0.1"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        # Clear any console:ratelimit:* keys
        keys = subprocess.check_output(
            ["docker", "exec", "aws-dummy-system-redis", "valkey-cli", "-a", redis_pw, "KEYS", "console:ratelimit:*"],
            stderr=subprocess.DEVNULL,
            text=True,
        ).splitlines()
        for k in keys:
            if k.strip():
                subprocess.run(["docker", "exec", "aws-dummy-system-redis", "valkey-cli", "-a", redis_pw, "DEL", k.strip()], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    clear_rl()
    anon = Client()

    print("=== SECURITY QA SCENARIOS (S1-S8) ===")

    # S1: Unauthenticated access blocked
    for ep in ["/api/overview", "/api/ec2/instances", "/api/batch/jobs", "/api/aws/s3/buckets", "/api/audit-logs"]:
        st, _, _ = anon.req("GET", ep)
        assert st == 401, f"S1 failed for {ep}: got {st}"
    print("[PASS] S1: Unauthenticated access blocked (401)")

    # S2: Security headers
    st, hdrs, _ = anon.req("GET", "/health")
    assert st == 200
    lower_hdrs = {k.lower(): v for k, v in hdrs.items()}
    assert lower_hdrs.get("x-content-type-options") == "nosniff"
    assert lower_hdrs.get("x-frame-options") == "DENY"
    assert lower_hdrs.get("referrer-policy") == "no-referrer"
    assert "content-security-policy" in lower_hdrs
    print("[PASS] S2: Security headers (CSP, X-Frame-Options, nosniff, Referrer-Policy) verified")

    # S3: Wrong password and wrong TOTP rejected
    st, _, _ = anon.req("POST", "/api/auth/login", {"username": admin_user, "password": "wrong-password", "totp_code": "000000"})
    assert st == 401, f"S3 wrong pw expected 401, got {st}"
    st, _, _ = anon.req("POST", "/api/auth/login", {"username": admin_user, "password": admin_pw, "totp_code": "000000"})
    assert st == 401, f"S3 wrong totp expected 401, got {st}"
    print("[PASS] S3: Wrong password & wrong TOTP rejected (401)")

    # S6: Rate limiting after 5 failed attempts
    for _ in range(3):
        anon.req("POST", "/api/auth/login", {"username": admin_user, "password": "wrong", "totp_code": "000000"})
    st, _, _ = anon.req("POST", "/api/auth/login", {"username": admin_user, "password": admin_pw, "totp_code": generate_totp(totp_secret)})
    assert st == 429, f"S6 rate limit expected 429, got {st}"
    print("[PASS] S6: Brute-force rate limit triggered (429)")
    clear_rl()

    # Valid login with TOTP
    authed = Client()
    st, _, data = authed.req("POST", "/api/auth/login", {"username": admin_user, "password": admin_pw, "totp_code": generate_totp(totp_secret)})
    assert st == 200 and data.get("csrf_token"), f"Login failed: {st} {data}"
    authed.csrf = data["csrf_token"]
    print("[PASS] Login with Password + TOTP 2FA succeeded")

    # S4: Missing/invalid CSRF rejected
    st, _, _ = authed.req("POST", "/api/aws/ssm/parameters", {"name": "/bio/qa", "value": "1"}, include_csrf=False)
    assert st == 403, f"S4 missing CSRF expected 403, got {st}"
    st, _, _ = authed.req("POST", "/api/aws/ssm/parameters", {"name": "/bio/qa", "value": "1"}, headers={"X-CSRF-Token": "invalid"})
    assert st == 403, f"S4 invalid CSRF expected 403, got {st}"
    print("[PASS] S4: Missing/invalid CSRF token rejected (403)")

    # S5: Host container isolation
    for bad_name in ["gc_pubchem_pg", "aws-dummy-system-console"]:
        st, _, _ = authed.req("POST", f"/api/containers/{bad_name}/stop")
        assert st == 403, f"S5 isolation failed for {bad_name}: got {st}"
    st, _, _ = authed.req("GET", "/api/containers/gc_pubchem_pg/logs")
    assert st == 403, f"S5 logs isolation failed: got {st}"
    print("[PASS] S5: Host & self-container isolation enforced (403)")

    print("\n=== FUNCTIONAL QA SCENARIOS (F1-F5) ===")

    # F1: Overview metrics
    st, _, ov = authed.req("GET", "/api/overview")
    assert st == 200 and len(ov["gpus"]) >= 3 and len(ov["containers"]) >= 23, f"F1 failed: gpus={len(ov.get('gpus', []))}, containers={len(ov.get('containers', []))}"
    print(f"[PASS] F1: Overview metrics ({len(ov['gpus'])} GPUs, {len(ov['containers'])} managed containers)")

    # F2: Container logs
    st, _, logs = authed.req("GET", "/api/containers/aws-dummy-system-batch-api/logs?tail=20")
    assert st == 200 and len(logs.get("logs", "")) > 0
    print("[PASS] F2: Container logs retrieved via console")

    # F3: GPU Batch waiting + execution + MinIO log view
    st, _, wj = authed.req("POST", "/api/batch/jobs", {"job_name": "qa-wait", "image": "nvidia/cuda:12.8.1-base-ubuntu24.04", "command": ["nvidia-smi"], "required_vram_mb": 200000})
    assert st == 200
    time.sleep(5)
    st, _, jobs = authed.req("GET", "/api/batch/jobs")
    found_w = [j for j in jobs["jobs"] if j["job_id"] == wj["job_id"]][0]
    assert found_w["status"] == "RUNNABLE", f"F3 wait expected RUNNABLE, got {found_w['status']}"
    authed.req("POST", f"/api/batch/jobs/{wj['job_id']}/cancel")

    st, _, rj = authed.req("POST", "/api/batch/jobs", {"job_name": "qa-run", "image": "nvidia/cuda:12.8.1-base-ubuntu24.04", "command": ["nvidia-smi", "-L"], "required_vram_mb": 1024})
    assert st == 200
    for _ in range(25):
        _, _, jobs = authed.req("GET", "/api/batch/jobs")
        found_r = [j for j in jobs["jobs"] if j["job_id"] == rj["job_id"]][0]
        if found_r["status"] in ("SUCCEEDED", "FAILED"):
            break
        time.sleep(2)
    assert found_r["status"] == "SUCCEEDED", f"F3 run failed: {found_r}"
    st, _, blog = authed.req("GET", f"/api/batch/jobs/{rj['job_id']}/logs")
    assert st == 200 and "GPU" in blog["logs"]
    print("[PASS] F3: GPU Batch waiting, execution, and MinIO log retrieval verified")

    # F4: EC2 launch + WebSocket terminal command + stop + start + terminate
    st, _, inst = authed.req("POST", "/api/ec2/instances", {"name": "qa-ec2", "instance_type": "t3.micro"})
    assert st == 200
    iid = inst["instance_id"]
    time.sleep(2)
    cookie_val = [c.value for c in authed.cj if c.name == "aws_dummy_session"][0]
    ws_out = subprocess.check_output(
        [
            "docker",
            "exec",
            "aws-dummy-system-console",
            "python3",
            "-c",
            (
                "import asyncio, websockets\n"
                "async def run():\n"
                f"  async with websockets.connect('ws://127.0.0.1:8090/ws/ec2/{iid}/terminal', additional_headers={{'Cookie': 'aws_dummy_session={cookie_val}'}}) as ws:\n"
                "    await ws.send('uname -a\\nexit\\n')\n"
                "    out = ''\n"
                "    for _ in range(10):\n"
                "      try: out += await asyncio.wait_for(ws.recv(), timeout=1.5)\n"
                "      except Exception: break\n"
                "    print(out)\n"
                "asyncio.run(run())"
            ),
        ],
        text=True,
    )
    assert "Linux" in ws_out, f"F4 WebSocket terminal failed: {ws_out}"
    assert authed.req("POST", f"/api/ec2/instances/{iid}/stop")[0] == 200
    assert authed.req("POST", f"/api/ec2/instances/{iid}/start")[0] == 200
    assert authed.req("DELETE", f"/api/ec2/instances/{iid}")[0] == 200
    print("[PASS] F4: EC2 launch, WebSocket terminal ('uname -a'), stop, start, terminate verified")

    # F5: S3, SQS, SSM, DynamoDB
    assert authed.req("POST", "/api/aws/s3/objects", {"bucket": "bio-data", "key": "qa/test.txt", "content": "qa-ok"})[0] == 200
    st, _, objs = authed.req("GET", "/api/aws/s3/objects?bucket=bio-data&prefix=qa/")
    assert st == 200 and any(o["key"] == "qa/test.txt" for o in objs["objects"])
    assert authed.req("DELETE", "/api/aws/s3/objects?bucket=bio-data&key=qa/test.txt")[0] == 200

    st, _, qs = authed.req("GET", "/api/aws/sqs/queues")
    q_url = qs["queues"][0]
    assert authed.req("POST", "/api/aws/sqs/send", {"queue_url": q_url, "message_body": "qa-sqs"})[0] == 200
    assert authed.req("POST", "/api/aws/ssm/parameters", {"name": "/bio/qa/key", "value": "qa-val"})[0] == 200
    assert authed.req("POST", "/api/aws/dynamodb/items", {"table_name": "bio-workflow-state", "item": {"pk": "qa-item", "v": "1"}})[0] == 200
    assert authed.req("DELETE", "/api/aws/dynamodb/items?table_name=bio-workflow-state&pk=qa-item")[0] == 200
    print("[PASS] F5: S3, SQS, SSM, DynamoDB operations verified")

    # S8: Audit logs recorded
    st, _, audits = authed.req("GET", "/api/audit-logs?limit=20")
    assert st == 200 and len(audits["logs"]) >= 5
    print(f"[PASS] S8: Audit logs recorded ({len(audits['logs'])} recent entries)")

    # S7: Logout invalidates session
    assert authed.req("POST", "/api/auth/logout")[0] == 200
    st, _, _ = authed.req("GET", "/api/overview")
    assert st == 401, f"S7 logout invalidation failed: got {st}"
    print("[PASS] S7: Logout invalidates session (401 on reuse)")

    print("\nALL SECURITY & FUNCTIONAL QA SCENARIOS PASSED!")


if __name__ == "__main__":
    main()
