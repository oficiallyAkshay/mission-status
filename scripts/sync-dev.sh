#!/bin/bash
# Copies the plugin into a Claude session's dev-mods folder, where the desktop app hot-reloads it.
# Refuses while an installed copy is on: the two compete for one pane. It reads the Claude settings and never changes them.
# usage: sync-dev.sh <dev-mods session folder>
[ -d "$1" ] || { echo "usage: sync-dev.sh <dev-mods session folder>"; exit 2; }
SRC="$(dirname "$0")/../plugins/mission-status"
node - "$1/mission-status" <<'EOF' || { echo "nothing copied"; exit 1; }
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
rsync -a --delete --exclude '.claude-plugin/types/' "$SRC/" "$1/mission-status/" && echo "synced to $1/mission-status" &&
  echo "The app reloads it only from a watched folder: load the plugin-authoring skill in the session first, then confirm that the pane reloaded."
