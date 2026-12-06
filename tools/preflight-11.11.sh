#!/usr/bin/env bash
# 11.11 DSH Web gateway preflight — READ ONLY.
#
# Run on the 11.11 server (root or sudo), then send the output back.
# It never prints secrets: settings/guard are reduced to selected fields;
# tokens, API keys and classifier keys are not printed.
#
#   sudo bash preflight-11.11.sh | tee /root/11.11-preflight.txt
#
# Override paths if the deployment differs:
#   DSH_ROOT=/home/dsh/.dsh TEMPLATE=/home/dsh/.dsh/profiles/web \
#   GUARD=/home/dsh/.dsh/mdt/guard.json USERS_ROOT=/home/dsh/.dsh-users \
#   KB_SHARED=/etc/dsh/knowledge-base/settings.json \
#   KB_DATA=/home/dsh/dsh-knowledge sudo -E bash preflight-11.11.sh

set -uo pipefail

DSH_ROOT="${DSH_ROOT:-/home/dsh/.dsh}"
TEMPLATE="${TEMPLATE:-$DSH_ROOT/profiles/web}"
GUARD="${GUARD:-$DSH_ROOT/mdt/guard.json}"
USERS_ROOT="${USERS_ROOT:-/home/dsh/.dsh-users}"
KB_SHARED="${KB_SHARED:-/etc/dsh/knowledge-base/settings.json}"
KB_DATA="${KB_DATA:-/home/dsh/dsh-knowledge}"

say() { printf '\n========== %s ==========\n' "$1"; }
run() { "$@" 2>&1 || true; }
exists() { [ -e "$1" ] && echo "exists: $1" || echo "missing: $1"; }

say "0. identity / tools"
id || true
echo "HOME=$HOME"
hostname -f 2>/dev/null || hostname 2>/dev/null || true
date
for c in node python3 git jq dsh systemctl; do
  printf '%-10s ' "$c"
  command -v "$c" || echo "not found"
done
run dsh --version

say "1. gateway / DSH_HOME"
run systemctl status dsh-gateway --no-pager
ps -eo pid,user,lstart,args 2>/dev/null | grep -E 'dsh-gateway|dsh web' | grep -v grep | head -20
exists "$DSH_ROOT"
run ls -la "$DSH_ROOT"
run ls -la "$DSH_ROOT/profiles"
run ls -la "$USERS_ROOT"
printf 'per-user dirs: '
find "$USERS_ROOT" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l

say "2. template profile package.json"
echo "template=$TEMPLATE"
exists "$TEMPLATE"
run ls -ld "$TEMPLATE/node_modules"
readlink -f "$TEMPLATE/node_modules" 2>/dev/null || true

if [ -f "$TEMPLATE/package.json" ]; then
  if command -v python3 >/dev/null; then
    python3 - "$TEMPLATE/package.json" <<'PY'
import json, re, sys
p=sys.argv[1]
try:
    j=json.load(open(p))
except Exception as e:
    print('ERROR parsing package.json:', e); raise SystemExit
print('name:', j.get('name'))
print('version:', j.get('version'))
print('dependencies:')
for k,v in (j.get('dependencies') or {}).items():
    v=re.sub(r'//[^/@]+@', '//***@', str(v))
    print(' ', k, '=', v)
print('bundles:', ((j.get('dsh') or {}).get('profile') or {}).get('bundles'))
print('has dsh-knowledge-base-local:', 'dsh-knowledge-base-local' in (j.get('dependencies') or {}))
PY
  else
    echo "python3 unavailable; package.json (no secrets expected):"
    cat "$TEMPLATE/package.json"
  fi
else
  echo "missing template package.json"
fi

say "3. guard.json whitelist (no secret values)"
exists "$GUARD"
find "$DSH_ROOT" /etc/dsh /opt -maxdepth 5 -name guard.json -type f 2>/dev/null | head -20
if [ -f "$GUARD" ]; then
  if command -v python3 >/dev/null; then
    python3 - "$GUARD" <<'PY'
import json, sys
p=sys.argv[1]
try:
    j=json.load(open(p))
except Exception as e:
    print('ERROR parsing guard.json:', e); raise SystemExit
tools=j.get('tools') or {}
print('guard top-level keys:', list(j.keys()))
print('tools.enforce:', tools.get('enforce'))
print('tools.allow:', tools.get('allow'))
print('has kb_search:', 'kb_search' in (tools.get('allow') or []))
print('has kb_read:', 'kb_read' in (tools.get('allow') or []))
print('has kb_list:', 'kb_list' in (tools.get('allow') or []))
print('has kb_add:', 'kb_add' in (tools.get('allow') or []))
print('has kb_import:', 'kb_import' in (tools.get('allow') or []))
print('has kb_manage:', 'kb_manage' in (tools.get('allow') or []))
PY
  else
    echo "python3 unavailable; guard.json cannot be reduced safely, do not paste the whole file."
  fi
fi

say "4. internal GitLab reachability"
for url in \
  https://git.xrunda.com/mdt/dsh-plugin.git \
  https://git.xrunda.com/mdt/dsh-plugin-nursing-agent.git \
  https://git.xrunda.com/mdt/dsh-knowledge-base-local.git; do
  echo "--- $url"
  timeout 10 env GIT_TERMINAL_PROMPT=0 git ls-remote "$url" HEAD 2>&1 | head -3 || true
done

say "5. shared / per-user knowledge-base settings"
exists /etc/dsh
run ls -la /etc/dsh
find /etc/dsh -maxdepth 3 -type f 2>/dev/null | head -20
echo "shared settings: $KB_SHARED"
exists "$KB_SHARED"

if command -v python3 >/dev/null; then
  python3 - "$KB_SHARED" <<'PY'
import json, sys, os
p=sys.argv[1]
if not os.path.isfile(p):
    print('shared settings: missing')
    raise SystemExit
try:
    j=json.load(open(p))
except Exception as e:
    print('ERROR parsing shared settings:', e); raise SystemExit
print('shared rootDir:', j.get('rootDir'))
print('shared tools.allowWrite:', (j.get('tools') or {}).get('allowWrite'))
print('shared update.enabled:', (j.get('update') or {}).get('enabled'))
print('shared security keys:', list((j.get('security') or {}).keys()))
print('shared embedding keys:', list((j.get('embedding') or {}).keys()))
PY
fi

echo '-- per-user knowledge-base settings --'
find "$USERS_ROOT" -maxdepth 3 -path '*/knowledge-base/settings.json' -type f 2>/dev/null | head -20
find /home/dsh -maxdepth 4 -path '*/knowledge-base/settings.json' -type f 2>/dev/null | head -20

say "6. KB data / disk"
exists "$KB_DATA"
run ls -ld "$KB_DATA"
run du -sh "$KB_DATA"
run ls "$KB_DATA"
if [ -f "$KB_DATA/kb.json" ] && command -v python3 >/dev/null; then
  python3 - "$KB_DATA/kb.json" <<'PY'
import json, sys
try:
    j=json.load(open(sys.argv[1]))
except Exception as e:
    print('ERROR parsing kb.json:', e); raise SystemExit
docs=j.get('docs') or []
cols=j.get('collections') or []
print('docs:', len(docs))
print('collections:', [(c.get('name'), c.get('description','')) for c in cols])
PY
fi
df -h /home/dsh /etc /opt 2>/dev/null || df -h / 2>/dev/null

say "7. existing knowledge-base plugin in template"
if [ -d "$TEMPLATE/node_modules/dsh-knowledge-base-local" ]; then
  node -e "console.log(require('$TEMPLATE/node_modules/dsh-knowledge-base-local/package.json').version)" 2>/dev/null \
    || grep '"version"' "$TEMPLATE/node_modules/dsh-knowledge-base-local/package.json" 2>/dev/null || true
  ls -la "$TEMPLATE/node_modules/dsh-knowledge-base-local" | head -20
else
  echo "dsh-knowledge-base-local: not installed in template"
fi

say "done"
echo "Do not paste tokens, classifier keys, or full settings/guard files. This script prints only selected fields."
