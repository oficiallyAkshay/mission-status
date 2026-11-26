#!/bin/bash
# Tests scripts/check.sh in a sandbox with a fake engine and a fake npx. usage: bash tests/check.test.sh
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T=$(mktemp -d)
PASS=0; BAD=0
ok() { PASS=$((PASS+1)); echo "ok   $1"; }
no() { BAD=$((BAD+1)); echo "FAIL $1"; }

# Sandbox repo: scripts/check.sh, a tiny plugin, a site build that does nothing, a committed bars.js.
S="$T/repo"; mkdir -p "$S/scripts" "$S/plugins/mission-status/hooks" "$S/plugins/mission-status/types" "$S/site/vendor" "$T/bin"
cp "$HERE/scripts/check.sh" "$S/scripts/check.sh"
echo 'export {}' > "$S/plugins/mission-status/hooks/a.ts"
echo 'export {}' > "$S/plugins/mission-status/types/index.d.ts"
echo 'built' > "$S/site/vendor/bars.js"
cat > "$S/site/build.mjs" <<'EOF'
import { appendFileSync } from "node:fs";
if (process.env.FAKE_FAIL === "site-build") process.exit(1);
if (process.env.FAKE_FAIL === "site-stale") appendFileSync(new URL("./vendor/bars.js", import.meta.url), "x");
EOF
git -C "$S" init -q && git -C "$S" add -A && git -C "$S" -c user.name=t -c user.email=t@t commit -qm init
# Fake engine: fails the step named in FAKE_FAIL; the test step prints a long output.
cat > "$T/bin/claude" <<'EOF'
#!/bin/bash
case "$1 $2" in
  "plugin validate") echo "✔ ok"; [ "$FAKE_FAIL" = validate ] && { echo "✘ bad"; exit 1; } ;;
  "plugin test") for i in 1 2 3 4 5 6 7 8; do echo "test-line-$i"; done; [ "$FAKE_FAIL" = tests ] && { echo "not ok test-line-FAILED"; exit 1; } ;;
  *) echo "fake-engine 0" ;;
esac
exit 0
EOF
cat > "$T/bin/npx" <<'EOF'
#!/bin/bash
[ "$FAKE_FAIL" = types ] && { echo "error TS2322: fake"; exit 2; }
echo "tsc ran with $*"; exit 0
EOF
chmod +x "$T/bin/claude" "$T/bin/npx"
echo 'declare const x: 1' > "$T/types.d.ts"
mkdir -p "$T/dev/mission-status/.claude-plugin/types/claude-code"; echo 'declare const x: 1' > "$T/dev/mission-status/.claude-plugin/types/claude-code/index.d.ts"

run() { # run <name> <env assignments...>; sets RC and the log in $T/log
  rm -f "$T/log"
  env -u CC_TYPES -u DEV_MODS -u FAKE_FAIL PATH="$T/bin:$PATH" CLAUDE_BIN="$T/bin/claude" LOG="$T/log" TEST_LOCK="$T/lock" "${@}" bash "$S/scripts/check.sh" > "$T/out" 2>&1
  RC=$?
}
git -C "$S" checkout -q -- site/vendor/bars.js

run CC_TYPES="$T/types.d.ts"
[ $RC -eq 0 ] && ok "all steps pass: exit 0" || no "all steps pass: exit $RC"
for step in validate types tests site-build site-stale; do
  git -C "$S" checkout -q -- site/vendor/bars.js
  run CC_TYPES="$T/types.d.ts" FAKE_FAIL=$step
  [ $RC -ne 0 ] && ok "$step fails: exit non-zero" || no "$step fails but exit 0"
  grep -q "tests (waits" "$T/out" && grep -q "site copy" "$T/out" && ok "$step: later steps still ran" || no "$step: later steps skipped"
done
git -C "$S" checkout -q -- site/vendor/bars.js

run DEV_MODS="$T/dev"
[ $RC -eq 0 ] && grep -q "tsc ran" "$T/out" && ok "types only in dev-mods copy: type-check runs, exit 0" || no "dev-mods types: exit $RC"

run DEV_MODS="$T/nowhere"
if [ $RC -ne 0 ] && grep -qF "$S/plugins/mission-status/.claude-plugin/types/claude-code/index.d.ts" "$T/out" && grep -qF "$T/nowhere/mission-status/.claude-plugin/types/claude-code/index.d.ts" "$T/out"; then ok "no types anywhere: exit non-zero, names every path"; else no "no types anywhere: exit $RC"; fi
run CC_TYPES="$T/missing.d.ts"
if [ $RC -ne 0 ] && grep -qF "$T/missing.d.ts" "$T/out"; then ok "CC_TYPES to a missing file: exit non-zero, names it"; else no "CC_TYPES missing: exit $RC"; fi

run CC_TYPES="$T/types.d.ts" FAKE_FAIL=tests
if grep -q "test-line-1" "$T/log" && grep -q "test-line-8" "$T/log" && grep -q "test-line-FAILED" "$T/log"; then ok "log holds the whole failing test output"; else no "log lacks the whole test output"; fi

rm -rf "$T"
echo "$PASS passed, $BAD failed"
[ $BAD -eq 0 ]
