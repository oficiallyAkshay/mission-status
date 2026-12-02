#!/bin/bash
# Tests scripts/sync-dev.sh in a sandbox config folder. usage: bash tests/sync-dev.test.sh
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T=$(mktemp -d)
PASS=0; BAD=0
ok() { PASS=$((PASS+1)); echo "ok   $1"; }
no() { BAD=$((BAD+1)); echo "FAIL $1"; }

C="$T/config"; D="$T/dev"; P="$T/project"; REC="$C/plugins/installed_plugins.json"
ID="mission-status@mission-status"
fresh() { # an empty config folder, and a destination that holds an older copy
  rm -rf "$C" "$D" "$P"; mkdir -p "$C/plugins" "$D/mission-status" "$P/.claude"
  echo old > "$D/mission-status/old.txt"
}
record() { printf '{"version":2,"plugins":{"%s":[%s]}}' "$1" "$2" > "$REC"; }
settings() { printf '{"enabledPlugins":{"%s":%s}}' "$2" "$3" > "$1"; }
run() {
  env -u CLAUDE_CODE_PLUGIN_CACHE_DIR HOME="$T/home" CLAUDE_CONFIG_DIR="$C" "$@" bash "$HERE/scripts/sync-dev.sh" "$D" > "$T/out" 2>&1
  RC=$?
}
said() { grep -qF -- "$1" "$T/out"; }
copied() { [ $RC -eq 0 ] && [ -f "$D/mission-status/hooks/hooks.json" ] && [ ! -e "$D/mission-status/old.txt" ]; }
refused() { [ $RC -ne 0 ] && [ -f "$D/mission-status/old.txt" ] && [ ! -e "$D/mission-status/hooks" ]; }
expect() { if "$1"; then ok "$2"; else no "$2: exit $RC, $(cat "$T/out")"; fi; }
USER_ROW='{"scope":"user"}'

# on_case <name>: the copy is refused, and the message names the copy, the turn-off command and the restore step.
on_case() {
  expect refused "$1: refused, nothing copied"
  if said "${2:-$ID}" && said "claude plugin disable ${2:-$ID} --scope ${3:-user}" && said "claude plugin enable ${2:-$ID} --scope ${3:-user}" && said "$D/mission-status"; then ok "$1: names the copy, the turn-off command and the restore step"; else no "$1: message: $(cat "$T/out")"; fi
}
fresh; record "$ID" "$USER_ROW"; settings "$C/settings.json" "$ID" true; BEFORE=$(cat "$C/settings.json" "$REC")
run; on_case "installed copy on"
[ "$(cat "$C/settings.json" "$REC")" = "$BEFORE" ] && ok "settings and record unchanged" || no "settings or record changed"
fresh; record "$ID" "$USER_ROW"
run; on_case "installed copy with no setting (on by default)"
fresh; record "mission-status@other" "$USER_ROW"; settings "$C/settings.json" "$ID" false
run; on_case "installed copy on from another marketplace" "mission-status@other"
fresh; record "$ID" "{\"scope\":\"local\",\"projectPath\":\"$P\"}"; settings "$C/settings.json" "$ID" false; settings "$P/.claude/settings.local.json" "$ID" true
run; on_case "installed copy on in one project only" "$ID" local
said "$P" && ok "project install: names the project" || no "project install: project not named"
fresh; mkdir "$T/root"; record "$ID" "$USER_ROW"; mv "$REC" "$T/root/"
run CLAUDE_CODE_PLUGIN_CACHE_DIR="$T/root"; on_case "record in a moved plugins folder"
fresh; mkdir -p "$T/home/.claude/plugins"; record "$ID" "$USER_ROW"; mv "$REC" "$T/home/.claude/plugins/"
run CLAUDE_CONFIG_DIR=; on_case "record in the home config folder"

fresh; record "$ID" "$USER_ROW"; settings "$C/settings.json" "$ID" false
run; expect copied "installed copy off: copied"
said "plugin-authoring skill" && said "watched" && said "confirm that the pane reloaded" && ok "a copy prints the watched-folder step" || no "watched-folder step missing: $(cat "$T/out")"
fresh; record "$ID" "{\"scope\":\"project\",\"projectPath\":\"$P\"}"; settings "$P/.claude/settings.json" "$ID" false
run; expect copied "installed copy off in its project: copied"
fresh; run; expect copied "no install record: copied"
fresh; record "another@market" "$USER_ROW"
run; expect copied "record without mission-status: copied"

for BROKEN in '{ not json' '' 'null' '{"version":2}' '{"plugins":[]}'; do
  fresh; printf '%s' "$BROKEN" > "$REC"
  run; expect refused "record '$BROKEN': refused, nothing copied"
  said "$REC" && ok "record '$BROKEN': named" || no "record '$BROKEN': not named: $(cat "$T/out")"
done
fresh; mkdir "$REC"
run; expect refused "record that is a folder: refused"
fresh; record "$ID" "$USER_ROW"; echo '{ not json' > "$C/settings.json"
run; expect refused "unreadable settings: refused"
said "$C/settings.json" && ok "unreadable settings: named" || no "unreadable settings: not named"

fresh; mkdir -p "$D/mission-status/.claude-plugin/types"; echo x > "$D/mission-status/.claude-plugin/types/keep"
run; copied && [ -f "$D/mission-status/.claude-plugin/types/keep" ] && ok "the engine's types folder is kept" || no "types folder lost: exit $RC"
D="$T/nowhere"; run; [ $RC -eq 2 ] && said "usage:" && ok "no destination: usage, exit 2" || no "no destination: exit $RC"

rm -rf "$T"
echo "$PASS passed, $BAD failed"
[ $BAD -eq 0 ]
