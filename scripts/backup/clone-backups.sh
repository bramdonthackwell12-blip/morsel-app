#!/usr/bin/env bash
# Clones the private backup repo over SSH with the deploy key in BACKUP_DEPLOY_KEY, and
# leaves the clone set up to push with the same key.
#
#   BACKUP_REPO=you/morsel-backups BACKUP_DEPLOY_KEY=... bash scripts/backup/clone-backups.sh <dir>
set -euo pipefail

dir=${1:?usage: clone-backups.sh <dir>}
repo=${BACKUP_REPO:?set BACKUP_REPO, such as you/morsel-backups}
if [ -z "${BACKUP_DEPLOY_KEY:-}" ]; then
  echo "::error::The BACKUP_DEPLOY_KEY secret is missing. docs/restore.md says how to add it."
  exit 1
fi

ssh_dir=$(mktemp -d)
chmod 700 "$ssh_dir"
# Strip carriage returns, in case the key was saved from Windows.
printf '%s\n' "$BACKUP_DEPLOY_KEY" | tr -d '\r' > "$ssh_dir/key"
chmod 600 "$ssh_dir/key"
# GitHub's published host key, from https://api.github.com/meta
echo "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl" > "$ssh_dir/known_hosts"

ssh_command="ssh -i $ssh_dir/key -o IdentitiesOnly=yes -o UserKnownHostsFile=$ssh_dir/known_hosts -o StrictHostKeyChecking=yes"
GIT_SSH_COMMAND=$ssh_command git clone --quiet --depth 1 "git@github.com:$repo.git" "$dir"
git -C "$dir" config core.sshCommand "$ssh_command"
git -C "$dir" config user.name "morsel-backup"
git -C "$dir" config user.email "41898282+github-actions[bot]@users.noreply.github.com"
echo "Cloned $repo: $(find "$dir/dumps" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l) dumps so far"
