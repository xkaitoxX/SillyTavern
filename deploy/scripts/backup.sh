#!/bin/sh
# Linux/VPS equivalent of backup.ps1. Cron: 0 4 * * * /opt/sillytavern/deploy/scripts/backup.sh
set -eu
DEPLOY_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/sillytavern}"
KEEP="${KEEP:-14}"
mkdir -p "$BACKUP_DIR" "$DEPLOY_DIR/logs"
chmod 700 "$BACKUP_DIR"
DEST="$BACKUP_DIR/sillytavern-$(date +%F_%H%M).tar.gz"
tar -czf "$DEST" -C "$DEPLOY_DIR" data config
chmod 600 "$DEST"
ls -1t "$BACKUP_DIR"/sillytavern-*.tar.gz | tail -n +"$((KEEP + 1))" | xargs -r rm -f
echo "$(date -Is) OK $DEST" >> "$DEPLOY_DIR/logs/backup.log"
