#!/bin/bash
# Tests scripts/check.sh in a sandbox with a fake engine and a fake npx. usage: bash tests/check.test.sh
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T=$(mktemp -d)
PASS=0; BAD=0
ok() { PASS=$((PASS+1)); echo "ok   $1"; }
no() { BAD=$((BAD+1)); echo "FAIL $1"; }

# Sandbox repo: scripts/check.sh, a tiny plugin, a site build that does nothing, a committed bars.js.
S="$T/repo"; mkdir -p "$S/scripts" "$S/tests" "$S/plugins/mission-status/hooks" "$S/plugins/mission-status/types" "$S/site/vendor" "$T/bin"
cp "$HERE/scripts/check.sh" "$S/scripts/check.sh"
cp "$HERE/tests/plugin.test.sh" "$S/tests/plugin.test.sh"
cp "$HERE/.gitignore" "$S/.gitignore"
echo 'export {}' > "$S/plugins/mission-status/hooks/a.ts"
echo 'export {}' > "$S/plugins/mission-status/types/index.d.ts"
echo 'built' > "$S/site/vendor/bars.js"
cat > "$S/site/build.mjs" <<'EOF'
import { appendFileSync } from "node:fs";
if (process.env.FAKE_FAIL === "site-build") process.exit(1);
if (process.env.FAKE_FAIL === "site-stale") appendFileSync(new URL("./vendor/bars.js", import.meta.url), "x");
EOF
git -C "$S" init -q && git -C "$S" add -A && git -C "$S" -c user.name=t -c user.email=t@t commit -qm init
# Fake engine: fails the step named in FAKE_FAIL. The test step prints the engine's own format: a passing test is one
# line, a failing one is a line and its message, each line of it indented by two spaces.
cat > "$T/bin/claude" <<'EOF'
#!/bin/bash
passes() { for i in $(seq 1 700); do echo "(pass) passing test $i with a name long enough to fill the console [0.10ms]"; done; }
fails() { echo "(fail) failing test $1 [1.20ms]"; echo "  AssertionError: expect(received).toBe()"; echo "  "; echo "  Expected: \"$1-expected\""; echo "  Received: \"$1-received\""; }
counts() { printf '\n %s pass\n %s fail\nRan %s tests across 2 files. [9.92s]\n' "$1" "$2" "$(($1 + $2))"; }
case "$1 $2" in
  "plugin validate") echo "✔ ok"; [ "$FAKE_FAIL" = validate ] && { echo "✘ bad"; exit 1; } ;;
  "plugin test")
    case "$FAKE_FAIL" in
      tests) echo "tests/a.test.tsx:"; fails first; passes; fails middle; printf '\ntests/b.test.tsx:\n'; passes; fails last; counts 1400 3; exit 7 ;;
      many-failures) echo "tests/a.test.tsx:"; for n in $(seq 1 600); do fails "$n"; done; counts 0 600; exit 1 ;;
      long-message) echo "tests/a.test.tsx:"; echo "(fail) failing test long"; echo "  Expected: $(passes | tr -d '\n')"; echo "  Received: \"long-received\""; passes | sed 's/^/  /'; fails after; counts 0 2; exit 1 ;;
      crash) for i in $(seq 1 4000); do echo "engine noise $i"; done; echo "engine crashed: no space"; exit 9 ;;
      half) echo "tests/a.test.tsx:"; fails first; passes; echo "engine died here"; exit 9 ;;
      *) echo "tests/a.test.tsx:"; passes; counts 700 0 ;;
    esac ;;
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

# The test runner, alone and through the check.
TLOG="$S/.test-log/plugin-test.log"
runner() { # runner <env assignments...>; sets RC, output in $T/out
  env -u FAKE_FAIL CLAUDE_BIN="$T/bin/claude" TEST_LOCK="$T/lock" "${@}" bash "$S/tests/plugin.test.sh" > "$T/out" 2>&1
  RC=$?
}
size() { wc -c < "$1" | tr -d ' '; }
small() { [ "$(size "$T/out")" -lt 30000 ]; }
named() { tail -1 "$T/out" | grep -qF "$TLOG"; }
whole() { FAKE_FAIL="$1" "$T/bin/claude" plugin test > "$T/want"; cmp -s "$T/want" "$TLOG"; }
every() { # each failing name and message, and the counts
  for n in first middle last; do grep -qF "failing test $n" "$T/out" && grep -qF "Expected: \"$n-expected\"" "$T/out" && grep -qF "Received: \"$n-received\"" "$T/out" || return 1; done
  grep -q "1400 pass" "$T/out" && grep -q " 3 fail" "$T/out" && grep -q "Ran 1403 tests" "$T/out" && grep -q "tests/b.test.tsx" "$T/out"
}
for how in runner check; do
  rm -rf "$S/.test-log"
  if [ $how = runner ]; then runner FAKE_FAIL=tests; else run CC_TYPES="$T/types.d.ts" FAKE_FAIL=tests; fi
  whole tests && [ "$(size "$TLOG")" -gt 100000 ] && ok "$how: the log holds the whole output, over 100 KB" || no "$how: the log lacks the whole output"
  every && ok "$how: the counts and each failing name and message are shown" || no "$how: a count, name or message is missing"
  small && ! grep -q "(pass)" "$T/out" && ok "$how: under 30 KB, no passing line" || no "$how: $(size "$T/out") bytes, or a passing line"
  named && ok "$how: the last line names the log" || no "$how: last line: $(tail -1 "$T/out")"
done
runner FAKE_FAIL=tests
[ $RC -eq 7 ] && ok "runner: exit status is the engine's" || no "runner: exit $RC, the engine's was 7"
runner
[ $RC -eq 0 ] && grep -q "700 pass" "$T/out" && named && ! grep -q "(pass)" "$T/out" && whole "" && ok "a passing run: counts, the log's path, exit 0" || no "a passing run: exit $RC"

runner FAKE_FAIL=many-failures
SHOWN=$(grep -c "^(fail)" "$T/out")
small && named && [ "$SHOWN" -gt 50 ] && grep -q "$((600 - SHOWN)) more failures" "$T/out" && whole many-failures && ok "too many failures: under 30 KB, says how many it left out" || no "too many failures: $(size "$T/out") bytes, $SHOWN shown"
runner FAKE_FAIL=long-message
small && named && grep -q "failing test long" "$T/out" && grep -q "long-received" "$T/out" && [ "$(grep -c "cut: the log holds" "$T/out")" -eq 2 ] && grep -q "after-received" "$T/out" && ok "one message over the limit: cut, and the next failure is still shown" || no "one message over the limit: $(size "$T/out") bytes"
runner FAKE_FAIL=crash
[ $RC -eq 9 ] && small && named && grep -q "engine crashed: no space" "$T/out" && ok "no test result: the end of the log, the engine's exit" || no "no test result: exit $RC"
runner FAKE_FAIL=half
[ $RC -eq 9 ] && small && named && grep -q "first-received" "$T/out" && grep -q "engine died here" "$T/out" && ok "a run that stops half way: its failure and the end of the log" || no "half a run: exit $RC"
run CC_TYPES="$T/types.d.ts" FAKE_FAIL=crash
[ $RC -ne 0 ] && small && grep -q "engine crashed: no space" "$T/out" && ok "check: no test result: the end of the log, exit non-zero" || no "check: no test result: exit $RC"

# A runner that meets a held lock says so and waits; its log is not replaced meanwhile. The fake lock holder frees itself.
if command -v lockf >/dev/null; then HOLD=(lockf -k "$T/lock"); else HOLD=(flock "$T/lock"); fi
"${HOLD[@]}" bash -c "touch '$T/held'; until [ -f '$T/go' ]; do sleep 0.1; done" & HOLDER=$!
until [ -f "$T/held" ]; do sleep 0.1; done
rm -rf "$S/.test-log"
CLAUDE_BIN="$T/bin/claude" TEST_LOCK="$T/lock" bash "$S/tests/plugin.test.sh" > "$T/waited" 2>&1 & WAITER=$!
for i in $(seq 1 100); do grep -q "waiting" "$T/waited" && break; kill -0 $WAITER 2>/dev/null || break; sleep 0.1; done
grep -q "waiting" "$T/waited" && [ ! -f "$TLOG" ] && ok "a held lock: the runner says that it waits, and writes no log" || no "a held lock: $(cat "$T/waited")"
touch "$T/go"; wait $HOLDER
wait $WAITER && grep -q "700 pass" "$T/waited" && ok "a freed lock: the runner runs" || no "a freed lock: the runner did not run"

[ -z "$(git -C "$S" status --porcelain)" ] && ok "a run leaves no file in git status" || no "git status: $(git -C "$S" status --porcelain)"

rm -rf "$T"
echo "$PASS passed, $BAD failed"
[ $BAD -eq 0 ]
