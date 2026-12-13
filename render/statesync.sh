#!/bin/bash
# statesync.sh save|restore
# Saves / restores the whole /data folder (Beeper bridge logins + the bot's memory and settings) as ONE
# encrypted file in your PRIVATE GitHub repo, so a free host with a wiped disk keeps your links and memory.
# Needs BACKUP_GITHUB_REPO (you/socialbot-memory) and BACKUP_GITHUB_TOKEN (fine-grained, Contents read/write
# on that repo only). Encryption: AES-256 (openssl, PBKDF2) with BACKUP_PASSPHRASE or your CONTROL_SECRET.
set -euo pipefail
REPO="${BACKUP_GITHUB_REPO:-}"
TOKEN="${BACKUP_GITHUB_TOKEN:-}"
FILE="${STATE_FILE:-socialbot-state.tgz.enc}"
BRANCH="${BACKUP_BRANCH:-main}"
DATA="${STATE_DIR:-/data}"
MAX_BYTES=$((70 * 1024 * 1024))
export PASS="${BACKUP_PASSPHRASE:-${CONTROL_SECRET:-}}"
API="https://api.github.com/repos/$REPO"
LAST=/tmp/statesync.last

if [ -z "$REPO" ] || [ -z "$TOKEN" ]; then
  echo "statesync: BACKUP_GITHUB_REPO / BACKUP_GITHUB_TOKEN not set - links and memory will NOT survive a restart"
  exit 0
fi
[[ "$REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "statesync: bad BACKUP_GITHUB_REPO"; exit 1; }
[ "${#PASS}" -ge 12 ] || { echo "statesync: passphrase too short"; exit 1; }
H=(-H "Authorization: Bearer $TOKEN" -H "X-GitHub-Api-Version: 2022-11-28" -H "User-Agent: socialbot-statesync")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

check_private() {
  local p
  p=$(curl -fsS "${H[@]}" "$API" | jq -r '.private') || { echo "statesync: cannot see $REPO with this token"; return 1; }
  [ "$p" = true ] || { echo "statesync: $REPO is public; make it private"; return 1; }
}

case "${1:-}" in
  restore)
    code=$(curl -sS -o "$tmp/s.enc" -w '%{http_code}' "${H[@]}" -H 'Accept: application/vnd.github.raw+json' "$API/contents/$FILE?ref=$BRANCH")
    if [ "$code" = 404 ]; then echo "statesync: nothing saved yet (first start)"; exit 0; fi
    [ "$code" = 200 ] || { echo "statesync: download failed (HTTP $code)"; exit 1; }
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:PASS -in "$tmp/s.enc" -out "$tmp/s.tgz" \
      || { echo "statesync: wrong passphrase / CONTROL_SECRET"; exit 1; }
    tar -xzf "$tmp/s.tgz" -C "$DATA"
    echo "statesync: restored $(du -sh "$DATA" | cut -f1) from $REPO/$FILE"
    ;;
  save)
    tar -cf "$tmp/s.tar" -C "$DATA" --exclude='./beeper/*[Cc]ache*' --exclude='*.log' --exclude='./beeper/logs' --exclude='./beeper/media' .
    sum=$(sha256sum "$tmp/s.tar" | cut -c1-64)
    if [ -f "$LAST" ] && [ "$(cat "$LAST")" = "$sum" ]; then exit 0; fi
    gzip -n -6 "$tmp/s.tar"
    size=$(stat -c %s "$tmp/s.tar.gz")
    [ "$size" -lt "$MAX_BYTES" ] || { echo "statesync: state is $((size / 1048576)) MB, too big for one GitHub file; not saved"; exit 1; }
    check_private
    openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:PASS -in "$tmp/s.tar.gz" -out "$tmp/s.enc"
    sha=$(curl -fsS "${H[@]}" "$API/contents/?ref=$BRANCH" 2>/dev/null | jq -r --arg f "$FILE" '.[]? | select(.name == $f) | .sha' || true)
    base64 -w0 "$tmp/s.enc" > "$tmp/s.b64"
    rm -f "$tmp/s.enc" "$tmp/s.tar.gz"
    jq -n --rawfile c "$tmp/s.b64" --arg m "SocialBot state $(date -u +%FT%TZ)" --arg b "$BRANCH" --arg s "$sha" \
      '{message: $m, content: $c, branch: $b} + (if $s != "" then {sha: $s} else {} end)' > "$tmp/body.json"
    rm -f "$tmp/s.b64"
    code=$(curl -sS -o "$tmp/out.json" -w '%{http_code}' -X PUT "${H[@]}" -H 'Content-Type: application/json' --data-binary @"$tmp/body.json" "$API/contents/$FILE")
    if { [ "$code" = 404 ] || [ "$code" = 422 ]; } && [ -z "$sha" ]; then
      jq 'del(.branch)' "$tmp/body.json" > "$tmp/body2.json"
      code=$(curl -sS -o "$tmp/out.json" -w '%{http_code}' -X PUT "${H[@]}" -H 'Content-Type: application/json' --data-binary @"$tmp/body2.json" "$API/contents/$FILE")
    fi
    case "$code" in
      200|201) echo "$sum" > "$LAST"; echo "statesync: saved $((size / 1024)) KB to $REPO/$FILE" ;;
      *) echo "statesync: save failed (HTTP $code): $(head -c 200 "$tmp/out.json")"; exit 1 ;;
    esac
    ;;
  *) echo "usage: statesync.sh save|restore"; exit 2 ;;
esac
