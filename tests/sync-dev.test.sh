#!/bin/bash
# Tests scripts/sync-dev.sh in a sandbox with a local remote, a config folder and a fake check. usage: bash tests/sync-dev.test.sh
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T=$(cd "$(mktemp -d)" && pwd -P)
PASS=0; BAD=0
ok() { PASS=$((PASS+1)); echo "ok   $1"; }
no() { BAD=$((BAD+1)); echo "FAIL $1"; sed 's/^/     /' "$T/out"; }

# Sandbox: a bare remote, and a clone with the real script, the real stamp file, a tiny plugin and a check that
# runs the real scripts/check.sh contract only: it records DEV_MODS and fails when FAKE_FAIL is set.
export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1 HOME="$T/home"
unset CLAUDE_CONFIG_DIR CLAUDE_CODE_PLUGIN_CACHE_DIR
printf '[user]\n name = t\n email = t@t\n[init]\n defaultBranch = main\n' > "$T/gitconfig"
mkdir -p "$HOME/.claude/mission-status"
R="$T/remote.git"; S="$T/repo"; P="$S/plugins/mission-status"
git init -q --bare "$R"; git init -q "$S"; git -C "$S" remote add origin "$R"
mkdir -p "$S/scripts" "$P/hooks" "$P/.claude-plugin"
cp "$HERE/scripts/sync-dev.sh" "$S/scripts/"
cp "$HERE/plugins/mission-status/hooks/stamp.ts" "$P/hooks/"
echo '{ "name": "mission-status", "version": "1.2.3" }' > "$P/.claude-plugin/plugin.json"
echo 'export const a = 1' > "$P/hooks/a.ts"
printf '#!/bin/bash\necho "DEV_MODS=$DEV_MODS"\n[ -z "$FAKE_FAIL" ]\n' > "$S/scripts/check.sh"
printf '.DS_Store\n.claude-plugin/types/\n' > "$S/.gitignore"
git -C "$S" add -A; git -C "$S" commit -qm one; git -C "$S" push -q origin main

# The target: a session folder with an old copy and the engine's types beside it.
D="$T/dev-mods/s1"; M="$D/mission-status"
mkdir -p "$M/.claude-plugin/types/claude-code"; echo types > "$M/.claude-plugin/types/claude-code/index.d.ts"; echo old > "$M/old.ts"
REC="$HOME/.claude/mission-status/loaded-s1.json"
shot() { (cd "$T/dev-mods" && find . -type f -exec cksum {} + | sort); (cd "$T/outside" 2>/dev/null && find . -type f | sort); }
sync() { bash "$S/scripts/sync-dev.sh" "$@" > "$T/out" 2>&1; RC=$?; }
refuses() { # refuses <name> <words in the reason> <target> [env assignment]
  local before; before=$(shot)
  env ${4:+"$4"} bash "$S/scripts/sync-dev.sh" "$3" > "$T/out" 2>&1; RC=$?
  [ $RC -ne 0 ] && [ "$before" = "$(shot)" ] && grep -qF -- "$2" "$T/out" && ok "$1: refused, target unchanged" || no "$1: exit $RC"
}

# Refusals.
refuses "a failing check" "scripts/check.sh failed" "$D" FAKE_FAIL=1
grep -q "CC_TYPES" "$T/out" && ok "the refusal on the check names CC_TYPES" || no "CC_TYPES not named"
echo 'export const a = 2' > "$P/hooks/a.ts"
refuses "a changed plugin file" "plugins/mission-status/hooks/a.ts" "$D"
git -C "$S" add -A
refuses "a staged plugin file" "plugins/mission-status/hooks/a.ts" "$D"
git -C "$S" reset -q --hard
echo x > "$P/hooks/new.ts"
refuses "an untracked plugin file" "plugins/mission-status/hooks/new.ts" "$D"
rm "$P/hooks/new.ts"
git -C "$S" commit -q --allow-empty -m two
refuses "an unpushed commit" "not the head of a branch on the remote" "$D"
git -C "$S" push -q origin main; git -C "$S" reset -q --hard HEAD~1
refuses "a commit behind the remote main" "not the head of a branch on the remote" "$D"
git -C "$S" reset -q --hard origin/main
# A branch deleted on the remote still has a local remote-tracking ref: it is not a pushed branch.
git -C "$S" checkout -q -b gone; git -C "$S" commit -q --allow-empty -m gone; git -C "$S" push -q origin gone; git -C "$R" update-ref -d refs/heads/gone
refuses "a branch deleted on the remote" "not the head of a branch on the remote" "$D"
git -C "$S" checkout -q main
git -C "$S" remote set-url origin "$T/nowhere.git"
refuses "a failed fetch" "cannot read the remote" "$D"
git -C "$S" remote set-url origin "$R"
refuses "a target one folder too deep" "directly under a dev-mods folder" "$M"
mkdir -p "$T/outside/s1"
refuses "a target outside a dev-mods folder" "directly under a dev-mods folder" "$T/outside/s1"
refuses "the dev-mods folder itself" "directly under a dev-mods folder" "$T/dev-mods"
refuses "a target that does not exist" "usage" "$T/dev-mods/none"
ln -s "$T/outside/s1" "$T/dev-mods/link"
refuses "a session folder that is a link out of dev-mods" "directly under a dev-mods folder" "$T/dev-mods/link"
mkdir "$T/dev-mods/s2"; ln -s "$T/outside/s1" "$T/dev-mods/s2/mission-status"
refuses "a plugin folder that is a link" "is a link" "$T/dev-mods/s2"

# Read-back with no record, before any copy loaded.
sync --read-back "$D"
[ $RC -ne 0 ] && grep -q "no record" "$T/out" && ok "read-back, no record: non-zero with the reason" || no "read-back, no record: exit $RC"

# Copies.
copied() { # copied <name>
  local sha; sha=$(git -C "$S" rev-parse HEAD)
  sync "$D/"
  [ $RC -eq 0 ] && grep -qxF "export const COMMIT: string = '$sha'" "$M/hooks/stamp.ts" && cmp -s "$P/hooks/a.ts" "$M/hooks/a.ts" && ok "$1: copied with its stamp" || no "$1: exit $RC"
  grep -q "copied, not live yet" "$T/out" && grep -qxF "DEV_MODS=$D" "$T/out" && ok "$1: says not live yet, and the check got the target as DEV_MODS" || no "$1: message"
}
echo junk > "$P/.DS_Store"
copied "the head of the remote main"
[ ! -e "$M/old.ts" ] && [ ! -e "$M/.DS_Store" ] && [ -f "$M/.claude-plugin/types/claude-code/index.d.ts" ] && ok "old files go, ignored files stay out, the engine's types stay" || no "copied tree"
[ -z "$(git -C "$S" status --porcelain)" ] && ok "the repository's own stamp stays empty" || no "the source changed"
MAIN=$(git -C "$S" rev-parse HEAD)
git -C "$S" checkout -q -b feature; echo 'export const a = 3' > "$P/hooks/a.ts"; echo '{ "name": "mission-status", "version": "1.3.0" }' > "$P/.claude-plugin/plugin.json"
git -C "$S" commit -qam feature; git -C "$S" push -q origin feature
copied "the head of a pushed branch"
FEATURE=$(git -C "$S" rev-parse HEAD)

# Read-back.
echo "{\"version\":\"1.3.0\",\"commit\":\"$FEATURE\"}" > "$REC"
sync --read-back "$D"
[ $RC -eq 0 ] && grep -qF "1.3.0" "$T/out" && grep -qF "$FEATURE" "$T/out" && ok "read-back, a match: exit 0, prints the version and the commit" || no "read-back, a match: exit $RC"
echo "{\"version\":\"1.2.3\",\"commit\":\"$MAIN\"}" > "$REC"
sync --read-back "$D"
[ $RC -ne 0 ] && grep -qF "$MAIN" "$T/out" && grep -qF "$FEATURE" "$T/out" && ok "read-back, another commit: non-zero, names both" || no "read-back, another commit: exit $RC"
echo "{\"version\":\"1.2.3\",\"commit\":\"$FEATURE\"}" > "$REC"
sync --read-back "$D"
[ $RC -ne 0 ] && grep -qF "1.2.3" "$T/out" && ok "read-back, another version: non-zero" || no "read-back, another version: exit $RC"
echo '{}' > "$REC"
sync --read-back "$D"
[ $RC -ne 0 ] && grep -q "no record" "$T/out" && ok "read-back, the session ended: non-zero with the reason" || no "read-back, ended: exit $RC"
echo "{\"version\":\"1.3.0\",\"commit\":\"$FEATURE\"}" > "$REC"
git -C "$S" remote set-url origin "$T/nowhere.git"
sync --read-back "$D"
[ $RC -ne 0 ] && grep -q "cannot read the remote" "$T/out" && ok "read-back, a failed fetch: non-zero with the reason" || no "read-back, a failed fetch: exit $RC"
git -C "$S" remote set-url origin "$R"
# The remote branch moved on from another clone: the loaded build is no longer the pushed one.
git clone -q -b feature "$R" "$T/other"; git -C "$T/other" commit -q --allow-empty -m more; git -C "$T/other" push -q origin feature
sync --read-back "$D"
[ $RC -ne 0 ] && ok "read-back, the remote branch moved on: non-zero" || no "read-back, the remote moved on: exit $RC"
git -C "$S" checkout -q --detach
sync --read-back "$D"
[ $RC -ne 0 ] && grep -q "no branch is checked out" "$T/out" && ok "read-back, no branch checked out: non-zero with the reason" || no "read-back, detached: exit $RC"

# An installed copy that is on. The source is the pushed main again, so only the installed copy decides.
git -C "$S" checkout -q main
C="$T/config"; D="$T/dev-mods/s3"; P="$T/project"; REC="$C/plugins/installed_plugins.json"
ID="mission-status@mission-status"
fresh() { # an empty config folder, and a destination that holds an older copy
  rm -rf "$C" "$D" "$P"; mkdir -p "$C/plugins" "$D/mission-status" "$P/.claude"
  echo old > "$D/mission-status/old.txt"
}
record() { printf '{"version":2,"plugins":{"%s":[%s]}}' "$1" "$2" > "$REC"; }
settings() { printf '{"enabledPlugins":{"%s":%s}}' "$2" "$3" > "$1"; }
run() {
  env -u CLAUDE_CODE_PLUGIN_CACHE_DIR HOME="$T/home" CLAUDE_CONFIG_DIR="$C" "$@" bash "$S/scripts/sync-dev.sh" "$D" > "$T/out" 2>&1
  RC=$?
}
said() { grep -qF -- "$1" "$T/out"; }
copied() { [ $RC -eq 0 ] && [ -f "$D/mission-status/hooks/a.ts" ] && [ ! -e "$D/mission-status/old.txt" ]; }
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
