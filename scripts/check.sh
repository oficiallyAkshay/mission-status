#!/bin/bash
# Runs the checks on the plugin: validate, type-check, tests, site copy. Output streams and is kept in /tmp (LOG overrides).
# Exits non-zero when any step fails, and when the type-check cannot run (it never skips to a pass).
# CC_TYPES: the engine's claude-code.d.ts (the plugin-authoring skill prints its path when it loads). Without it, the
# types the engine lays beside a loaded dev copy are used when present (.claude-plugin/types/claude-code/index.d.ts),
# then those in the session's dev-mods copy: $DEV_MODS/mission-status/.claude-plugin/types/claude-code/index.d.ts,
# where DEV_MODS is the dev-mods session folder that scripts/sync-dev.sh syncs to.
# CLAUDE_BIN: the claude engine to validate and test with; use the desktop app's own engine, for the same API.
CLAUDE="${CLAUDE_BIN:-$(ls -d "$HOME"/Library/Application\ Support/Claude/claude-code/*/*/claude.app/Contents/MacOS/claude 2>/dev/null | sort -V | tail -1)}"
[ -x "$CLAUDE" ] || CLAUDE=claude
set -o pipefail
cd "$(dirname "$0")/../plugins/mission-status" || exit 2
TYPES_REL=.claude-plugin/types/claude-code/index.d.ts
TYPE_PLACES=()
[ -n "$CC_TYPES" ] && TYPE_PLACES+=("$CC_TYPES (CC_TYPES)")
TYPE_PLACES+=("$PWD/$TYPES_REL")
[ -n "$DEV_MODS" ] && TYPE_PLACES+=("$DEV_MODS/mission-status/$TYPES_REL (DEV_MODS)") || TYPE_PLACES+=("DEV_MODS is not set, so the dev-mods copy was not searched")
if [ -z "$CC_TYPES" ] || [ ! -f "$CC_TYPES" ]; then
  CC_TYPES=""
  for P in "$PWD/$TYPES_REL" "${DEV_MODS:+$DEV_MODS/mission-status/$TYPES_REL}"; do
    [ -n "$P" ] && [ -f "$P" ] && { CC_TYPES="$P"; break; }
  done
fi
LOG="${LOG:-/tmp/mission-status-check-$(date +%s).log}"
FAIL=0
{
  echo "[$(date -u +%FT%TZ)] engine $("$CLAUDE" --version 2>/dev/null)"; echo "[$(date -u +%FT%TZ)] validate"
  "$CLAUDE" plugin validate . 2>&1 | grep -E "✘|✔|❯"
  [ "${PIPESTATUS[0]}" -eq 0 ] || { echo "validate FAILED"; FAIL=1; }
  if [ -n "$CC_TYPES" ]; then
    TMP=$(mktemp -d); FILES=$(ls hooks/*.ts hooks/*.tsx types/index.d.ts | sed "s#^#\"$PWD/#; s#\$#\"#" | paste -sd, -)
    printf '{"compilerOptions":{"target":"es2023","lib":["es2023"],"types":[],"module":"esnext","moduleResolution":"bundler","strict":true,"noUncheckedIndexedAccess":true,"noUnusedLocals":true,"noEmit":true,"skipLibCheck":true,"jsx":"react","jsxFactory":"h","jsxFragmentFactory":"Fragment"},"files":["%s",%s]}' "$CC_TYPES" "$FILES" > "$TMP/tsconfig.json"
    echo "[$(date -u +%FT%TZ)] type-check"; if npx -y -p typescript@5.6.3 tsc -p "$TMP" 2>&1; then echo "type-check clean"; else echo "type-check FAILED"; FAIL=1; fi
  else
    echo "type-check FAILED: engine types not found. Looked in:"; printf '  %s\n' "${TYPE_PLACES[@]}"; echo "Set CC_TYPES to the engine's claude-code.d.ts, or DEV_MODS to the dev-mods session folder."; FAIL=1
  fi
  # One test run at a time on this machine, across all worktrees: each run starts a copy of Claude Code per test file, up to one per core.
  TEST_LOCK="${TEST_LOCK:-/tmp/mission-status-plugin-test.lock}"
  if command -v lockf >/dev/null; then LOCK=(lockf -k "$TEST_LOCK"); elif command -v flock >/dev/null; then LOCK=(flock "$TEST_LOCK"); else LOCK=(); fi
  echo "[$(date -u +%FT%TZ)] tests (waits while another check runs its tests)"
  "${LOCK[@]}" "$CLAUDE" plugin test . 2>&1 || { echo "tests FAILED"; FAIL=1; }
  # The site keeps a built copy of the drawing code; CI fails when it is stale.
  echo "[$(date -u +%FT%TZ)] site copy"
  if (cd ../.. && node site/build.mjs >/dev/null 2>&1 && git diff --quiet -- site/vendor/bars.js); then echo "site copy current"; else echo "site copy FAILED: build failed or site/vendor/bars.js changed: commit it"; FAIL=1; fi
  [ "$FAIL" -eq 0 ] && echo "check passed" || echo "check FAILED"
  [ "$FAIL" -eq 0 ]
} 2>&1 | tee "$LOG"
exit $?
