#!/bin/bash
# Runs the plugin's tests. Shows the counts and each failure, under 30 KB, and ends with the path of the full log.
# usage: bash tests/plugin.test.sh   Exits with the engine's status. CLAUDE_BIN: the engine (claude when not set).
ROOT="$(cd "$(dirname "$0")/.." && pwd)" || exit 2
LOG="$ROOT/.test-log/plugin-test.log"
# One test run at a time on this machine, across all worktrees: each run starts a copy of Claude Code per test file, up
# to one per core. The lock is held to the end, so no other run replaces the log while this one reads it.
if [ -z "$PLUGIN_TEST_LOCKED" ]; then
  TEST_LOCK="${TEST_LOCK:-/tmp/mission-status-plugin-test.lock}"
  if command -v lockf >/dev/null; then LOCK=(lockf -k "$TEST_LOCK"); NOW=(lockf -k -s -t 0 "$TEST_LOCK"); elif command -v flock >/dev/null; then LOCK=(flock "$TEST_LOCK"); NOW=(flock -n "$TEST_LOCK"); else LOCK=(); NOW=(); fi
  "${NOW[@]}" true || echo "waiting: another test run holds $TEST_LOCK"
  PLUGIN_TEST_LOCKED=1 exec "${LOCK[@]}" bash "$ROOT/tests/plugin.test.sh"
fi
unset PLUGIN_TEST_LOCKED
mkdir -p "$(dirname "$LOG")" && : > "$LOG" || { echo "the log cannot be written: $LOG"; exit 2; }
"${CLAUDE_BIN:-claude}" plugin test "$ROOT/plugins/mission-status" > "$LOG" 2>&1
RC=$?
# The engine prints "(fail) name", then the message with each line indented by two spaces. Sizes are in bytes.
# awk exits 1 when the output holds no result: no counts, or a failed run with no failure in it.
LC_ALL=C awk -v rc="$RC" -v line_max=2500 -v block_max=6000 -v all_max=20000 '
  function add(line) { if (length(line) > line_max) line = substr(line, 1, line_max) " ... cut: the log holds the rest"; if (length(block) + length(line) > block_max) { if (!cut) block = block substr(line, 1, block_max - length(block)) "\n  ... cut: the log holds the rest\n"; cut = 1 } else block = block line "\n" }
  function flush() {
    if (block == "") return
    if (shown + length(block) > all_max) left++; else { shown += length(block); printf "%s", block }
    fails++; block = ""; cut = 0
  }
  { gsub(/\033\[[0-9;]*m/, "") }
  /^\(fail\) / { flush(); if (rc != 0) { if (file != "") { add(file); file = "" } add($0) } next }
  block != "" && /^  / { add($0); next }
  { flush() }
  /^tests\/.*:$/ { file = $0 }
  /^ [0-9]+ [a-z]+$/ || /^Ran [0-9]+ tests? / { counts = counts $0 "\n" }
  /^Ran [0-9]+ tests? / { ran = 1 }
  END {
    flush()
    if (left) print "... " left " more failures: the log holds them"
    printf "%s", substr(counts, 1, 1000)
    exit !(ran && (rc == 0 || fails))
  }' "$LOG" || { echo "no full test result (exit $RC); the end of the log:"; tail -c 4000 "$LOG"; echo; }
echo "full test log: $LOG"
exit "$RC"
