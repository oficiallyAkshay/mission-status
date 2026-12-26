#!/bin/bash
# Runs the checks on the plugin: validate, type-check, site copy, drawing code, version. The plugin's tests run in CI; WITH_TESTS=1 runs them here too. Output streams and is kept in /tmp (LOG overrides).
# The tests step shows the counts and the failures; tests/plugin.test.sh keeps the engine's full output in .test-log/.
# The version steps read main from the remote named origin and, for a new version, the open pull requests through gh.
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
version_at() { git show "$1:$2/.claude-plugin/plugin.json" | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version'; } # version_at <commit> <plugin folder>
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
  if [ -n "$WITH_TESTS" ]; then
    echo "[$(date -u +%FT%TZ)] tests (waits while another check runs its tests)"
    CLAUDE_BIN="$CLAUDE" bash ../../tests/plugin.test.sh || { echo "tests FAILED"; FAIL=1; }
  else
    echo "[$(date -u +%FT%TZ)] tests not run here: CI runs them (WITH_TESTS=1 runs them)"
  fi
  # The site keeps a built copy of the drawing code; CI fails when it is stale.
  echo "[$(date -u +%FT%TZ)] site copy"
  if (cd ../.. && node site/build.mjs >/dev/null 2>&1 && git diff --quiet -- site/vendor/bars.js); then echo "site copy current"; else echo "site copy FAILED: build failed or site/vendor/bars.js changed: commit it"; FAIL=1; fi
  echo "[$(date -u +%FT%TZ)] drawing code"
  if node ../../scripts/check-drawing.mjs hooks; then echo "drawing code clean"; else echo "drawing code FAILED"; FAIL=1; fi
  # The version rule of CI (scripts/check-version.sh), on the current commit and the newest main.
  echo "[$(date -u +%FT%TZ)] version"
  if ! git fetch -q origin main || ! MAIN=$(git rev-parse FETCH_HEAD); then
    echo "version check FAILED: could not fetch main from origin: this check needs the remote named origin"; FAIL=1
  else
    if (cd ../.. && bash scripts/check-version.sh "$MAIN" HEAD); then echo "version check passed"; else echo "version check FAILED"; FAIL=1; fi
    # A new version of any plugin must not be the version that another open pull request claims for that plugin.
    # The open pull requests are read once, and only when a plugin's version moved.
    PRS=""; PRS_READ=0; BRANCH=$(git branch --show-current)
    for DIR in $(cd ../.. && git ls-tree -d --name-only HEAD plugins/); do
      git cat-file -e "HEAD:$DIR/.claude-plugin/plugin.json" 2>/dev/null || continue
      WAS=""; git cat-file -e "$MAIN:$DIR/.claude-plugin/plugin.json" 2>/dev/null && { WAS=$(version_at "$MAIN" "$DIR") || WAS="?"; }
      if [ "$WAS" = "?" ] || ! NOW=$(version_at HEAD "$DIR"); then
        echo "claimed version FAILED: could not read the version of $DIR"; FAIL=1; continue
      fi
      [ "$WAS" = "$NOW" ] && continue
      echo "[$(date -u +%FT%TZ)] claimed version of $DIR"
      if [ "$PRS_READ" -eq 0 ]; then
        if PRS=$(gh pr list --state open --limit 1000 --json number,headRefName --jq '.[] | "\(.number) \(.headRefName)"'); then PRS_READ=1; else PRS_READ=2; fi
      fi
      if [ "$PRS_READ" -eq 2 ]; then
        echo "claimed version FAILED: could not read the open pull requests: this check needs gh, signed in"; FAIL=1; continue
      fi
      CLAIMED=0
      while read -r NUMBER HEAD_BRANCH; do
        [ -z "$NUMBER" ] || [ "$HEAD_BRANCH" = "$BRANCH" ] && continue
        if ! git fetch -q origin "refs/pull/$NUMBER/head" </dev/null; then
          echo "claimed version FAILED: could not read the version of pull request $NUMBER"; CLAIMED=1
        elif ! git cat-file -e "FETCH_HEAD:$DIR/.claude-plugin/plugin.json" 2>/dev/null; then
          continue
        elif ! THEIRS=$(version_at FETCH_HEAD "$DIR"); then
          echo "claimed version FAILED: could not read the version of pull request $NUMBER"; CLAIMED=1
        elif [ "$THEIRS" = "$NOW" ]; then
          echo "claimed version FAILED: pull request $NUMBER already claims $NOW for $DIR: raise the version again"; CLAIMED=1
        fi
      done <<< "$PRS"
      if [ "$CLAIMED" -eq 0 ]; then echo "no other open pull request claims $NOW for $DIR"; else FAIL=1; fi
    done
  fi
  [ "$FAIL" -eq 0 ] && RESULT=passed || RESULT=FAILED
  echo "check $RESULT${WITH_TESTS:+; full test log: $(cd ../.. && pwd)/.test-log/plugin-test.log}"
  [ "$FAIL" -eq 0 ]
} 2>&1 | tee "$LOG"
exit $?
