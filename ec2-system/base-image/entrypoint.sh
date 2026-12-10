#!/bin/bash
set -e

if [ -n "${EC2_PUBLIC_KEY:-}" ]; then
    echo "${EC2_PUBLIC_KEY}" > /home/ubuntu/.ssh/authorized_keys
    chown ubuntu:ubuntu /home/ubuntu/.ssh/authorized_keys
    chmod 600 /home/ubuntu/.ssh/authorized_keys
fi

if [ -n "${EC2_USER_DATA:-}" ]; then
    echo "[EC2 UserData] Executing..." > /var/log/user-data.log
    bash -c "${EC2_USER_DATA}" >> /var/log/user-data.log 2>&1 || true
fi

exec /usr/sbin/sshd -D
