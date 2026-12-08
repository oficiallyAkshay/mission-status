// The update line of the live view (WS5), the pane's "Updated to x.y.z" ported: the live plugin is updated by Claude
// Code's own plugin updater, so the line says what the service runs. A newer copy's SessionStart restarts an older
// service when no page is open; while a page is open it writes its version to the state folder's `installed` file
// and the line says so until the restart.

import { readFileSync } from 'node:fs'

// How long the view shows "Updated to x.y.z" after the service starts on a newer version (as the pane).
export const UPDATED_SHOWN_MS = 60_000

// The version of the plugin copy a file runs from: its .claude-plugin/plugin.json two folders up; null outside one.
export function copyVersion(moduleUrl) {
  try {
    const v = JSON.parse(readFileSync(new URL('../../.claude-plugin/plugin.json', moduleUrl), 'utf8')).version
    return typeof v === 'string' ? v : null
  } catch { return null }
}

// True when version a is newer than b (x.y.z numbers; a missing part counts as 0).
export function isNewer(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d > 0
  }
  return false
}

// The one update line, or null. running: the service's version; last: the version the service ran before this start;
// installed: a newer copy's version that waits for the restart; startedAt: when this service started.
export function updateLine({ running, last, installed, startedAt, now }) {
  if (isNewer(installed, running)) return `Version ${installed} is installed. It starts at the next session start while no live view is open.`
  if (last && isNewer(running, last) && now - startedAt < UPDATED_SHOWN_MS) return `Updated to ${running}`
  return null
}
