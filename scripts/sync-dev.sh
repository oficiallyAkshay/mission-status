#!/bin/bash
# Copies the plugin, once, into a Claude session's dev-mods folder, where the desktop app reloads it when the turn ends.
# It copies only a checked build: the head of a branch on the remote, with a clean plugin folder and a passing
# scripts/check.sh. A refusal leaves the target as it was. The copied code carries a stamp: its commit.
# Refuses while an installed copy is on: the two compete for one pane. It reads the Claude settings and never changes them.
# --read-back: prints the build the session's pane loaded; exits 0 only when it is the pushed head of the branch
# checked out here. Run it in a later turn, after the reload.
# usage: sync-dev.sh [--read-back] <dev-mods session folder>
refuse() { echo "sync-dev: refused: $*" >&2; exit 1; }
MODE=copy; [ "$1" = --read-back ] && { MODE=read-back; shift; }
[ $# -eq 1 ] && [ -d "$1" ] || { echo "usage: sync-dev.sh [--read-back] <dev-mods session folder>" >&2; exit 2; }
TARGET="$(cd "$1" && pwd -P)" || exit 2
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)" || exit 2
PLUGIN=plugins/mission-status
MANIFEST=.claude-plugin/plugin.json
[ "$(basename "$(dirname "$TARGET")")" = dev-mods ] || refuse "$TARGET is not one session folder directly under a dev-mods folder. Give <...>/dev-mods/<session>."

if [ "$MODE" = copy ]; then
  node - "$TARGET/mission-status" <<'EOF' || { echo "nothing copied"; exit 1; }
const { readFileSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')
const read = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code === 'ENOENT') return undefined
    refuse(`cannot read ${file}, so an installed copy may be on: ${e.message}`)
  }
}
const refuse = (text) => {
  console.error(text)
  process.exit(1)
}
const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
const record = join(process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR || join(dir, 'plugins'), 'installed_plugins.json')
const list = read(record)
if (list === undefined) process.exit(0)
const plugins = list?.plugins
if (plugins === null || typeof plugins !== 'object' || Array.isArray(plugins)) refuse(`cannot read ${record}: it has no list of plugins`)
const on = new Map()
for (const [id, rows] of Object.entries(plugins)) {
  if (!id.startsWith('mission-status@')) continue
  for (const row of [rows].flat()) {
    // The first file that mentions the plugin decides, as in Claude Code; a plugin that no file mentions is on.
    const p = row?.projectPath
    const places = p ? [['local', join(p, '.claude', 'settings.local.json')], ['project', join(p, '.claude', 'settings.json')]] : []
    places.push(['user', join(dir, 'settings.json')])
    let scope = row?.scope ?? 'user'
    let isOn = true
    for (const [name, file] of places) {
      const value = read(file)?.enabledPlugins?.[id]
      if (value === undefined) continue
      scope = name
      isOn = value !== false
      break
    }
    if (isOn) on.set(`${id} ${scope} ${p}`, { id, scope, where: p && scope !== 'user' ? ` (run it in ${p})` : '' })
  }
}
if (on.size === 0) process.exit(0)
const lines = [...on.values()].flatMap(({ id, scope, where }) => [
  `An installed copy is on: ${id}. A test copy beside it competes for the same pane.`,
  `  Turn it off first: claude plugin disable ${id} --scope ${scope}${where}`,
  `  To restore it, remove the test copy ${process.argv[2]}, then run: claude plugin enable ${id} --scope ${scope}${where}`,
])
refuse(lines.join('\n'))
EOF
fi

# The branch heads as they are on the remote now, never the local record of them.
HEADS="$(GIT_TERMINAL_PROMPT=0 git -C "$ROOT" ls-remote --heads origin)" || refuse "cannot read the remote (origin). Check the network and the sign-in, then run this again."
field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(String(JSON.parse(s)[process.argv[1]]??""))}catch{console.log("")}})' "$1"; }

if [ "$MODE" = read-back ]; then
  RECORD="$HOME/.claude/mission-status/loaded-$(basename "$TARGET").json"
  COMMIT="$(field commit 2>/dev/null < "$RECORD")"; VERSION="$(field version 2>/dev/null < "$RECORD")"
  [ -n "$COMMIT" ] || refuse "no record of a loaded development copy for this session. Copy the build, end the turn, then run this again."
  echo "loaded: version $VERSION, commit $COMMIT"
  BRANCH="$(git -C "$ROOT" symbolic-ref -q --short HEAD)" || refuse "no branch is checked out here, so there is no pushed head to compare with."
  HEAD_AT="$(awk -v ref="refs/heads/$BRANCH" '$2 == ref { print $1 }' <<< "$HEADS")"
  [ -n "$HEAD_AT" ] || refuse "branch $BRANCH is not on the remote. Push it, copy the build, end the turn, then run this again."
  [ "$COMMIT" = "$HEAD_AT" ] || refuse "the pane loaded commit $COMMIT, but the pushed head of $BRANCH is $HEAD_AT. Copy that build, end the turn, then run this again."
  WANT="$(git -C "$ROOT" show "$HEAD_AT:$PLUGIN/$MANIFEST" | field version)"
  [ -n "$WANT" ] || refuse "cannot read the version of $HEAD_AT here. Run git fetch, then run this again."
  [ "$VERSION" = "$WANT" ] || refuse "the pane loaded version $VERSION, but $HEAD_AT is version $WANT. Copy the build again."
  echo "live: the pane runs the pushed head of $BRANCH"
  exit 0
fi

[ ! -L "$TARGET/mission-status" ] || refuse "$TARGET/mission-status is a link. Remove it, then run this again."
COMMIT="$(git -C "$ROOT" rev-parse HEAD)" || exit 2
DIRTY="$(git -C "$ROOT" status --porcelain --untracked-files=all -- "$PLUGIN")" || refuse "cannot read the state of $PLUGIN."
[ -z "$DIRTY" ] || refuse "the plugin folder holds changes that are not in a commit. Commit and push them, or remove them:
$DIRTY"
grep -qxF "$COMMIT" < <(awk '{ print $1 }' <<< "$HEADS") || refuse "$COMMIT is not the head of a branch on the remote. Update to the newest commit, or push this branch, then run this again."
DEV_MODS="$TARGET" bash "$ROOT/scripts/check.sh" || refuse "scripts/check.sh failed on $COMMIT. Fix what it lists. On the first copy to a session no engine types are there yet: set CC_TYPES to the engine's claude-code.d.ts."

# The commit's own files, so nothing git ignores is copied, with the stamp in before the watched folder sees them.
STAGE="$(mktemp -d)" || exit 2
trap 'rm -rf "$STAGE"' EXIT
set -o pipefail
git -C "$ROOT" archive "$COMMIT" "$PLUGIN" | tar -xf - -C "$STAGE" || refuse "cannot read the plugin of $COMMIT."
SRC="$STAGE/$PLUGIN"
git -C "$ROOT" show "$COMMIT:$PLUGIN/hooks/stamp.ts" | sed "s/^export const COMMIT: string = ''\$/export const COMMIT: string = '$COMMIT'/" >"$SRC/hooks/stamp.ts"
grep -qxF "export const COMMIT: string = '$COMMIT'" "$SRC/hooks/stamp.ts" || refuse "hooks/stamp.ts has no empty COMMIT line to fill."
rsync -a --checksum --delete --exclude '.claude-plugin/types/' "$SRC/" "$TARGET/mission-status/" || { echo "sync-dev: the copy failed part way: run this again." >&2; exit 1; }
echo "copied, not live yet: version $(field version < "$SRC/$MANIFEST"), commit $COMMIT, to $TARGET/mission-status. End the turn, then run: scripts/sync-dev.sh --read-back $TARGET"
echo "The app reloads it only from a watched folder: load the plugin-authoring skill in the session first, then confirm that the pane reloaded."
