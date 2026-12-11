#!/usr/bin/env bash
# One-time VM setup for the pocketware API. Run ON THE VM:
#   sudo bash setup-vm.sh ubuntu
#
# Installs a systemd service that is capped hard so it can never starve the check-in bot:
# 128 MB memory ceiling (measured ~65 MB), 20% of one CPU, lowest CPU and disk priority.
set -euo pipefail

DEPLOY_USER="${1:-${SUDO_USER:-}}"
if [[ -z "$DEPLOY_USER" || "$DEPLOY_USER" == "root" ]]; then
  echo "Usage: sudo bash setup-vm.sh <deploy-user>" >&2
  exit 1
fi
id "$DEPLOY_USER" >/dev/null

APP=/opt/pocketware
SYSTEMCTL="$(command -v systemctl)"

install -d -o "$DEPLOY_USER" -g "$DEPLOY_USER" -m 755 "$APP" "$APP/releases" "$APP/data"

cat > /etc/systemd/system/pocketware.service <<EOF
[Unit]
Description=pocketware backup API (.NET)
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Type=notify
User=$DEPLOY_USER
WorkingDirectory=$APP/current
EnvironmentFile=$APP/.env
Environment=DOTNET_ENVIRONMENT=Production
Environment=DB_PATH=$APP/data/pocketware.db
# Keep the .NET heap small and give memory back to the OS when idle.
Environment=DOTNET_GCHeapHardLimit=0x3000000
Environment=DOTNET_GCConserveMemory=7
Environment=DOTNET_TieredCompilation=1
ExecStart=$APP/current/Pocketware.Api
Restart=always
RestartSec=10
TimeoutStartSec=60

# Resource caps: the bot always wins.
MemoryHigh=96M
MemoryMax=128M
MemorySwapMax=0
CPUQuota=20%
Nice=10
CPUWeight=20
IOSchedulingClass=idle
TasksMax=64

NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=$APP/data
ProtectHome=read-only

[Install]
WantedBy=multi-user.target
EOF

SUDOERS=/etc/sudoers.d/pocketware
echo "$DEPLOY_USER ALL=(root) NOPASSWD: $SYSTEMCTL restart pocketware" > "$SUDOERS.tmp"
chmod 440 "$SUDOERS.tmp"
visudo -cf "$SUDOERS.tmp" >/dev/null
mv "$SUDOERS.tmp" "$SUDOERS"

if [[ ! -f "$APP/.env" ]]; then
  install -o "$DEPLOY_USER" -g "$DEPLOY_USER" -m 600 /dev/null "$APP/.env"
  echo "Created empty $APP/.env. Fill it from .env.example before starting."
fi

systemctl daemon-reload
systemctl enable pocketware >/dev/null
echo "Done. Fill $APP/.env, deploy a release to $APP/current, then: sudo systemctl start pocketware"
