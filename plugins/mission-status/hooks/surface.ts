import type { EngineInterface } from 'claude-code'
import { atom, read } from 'claude-code'

// True once the person closed the progress pane; only their own open (/mission-status) clears it.
const closedAtom = atom({ plugin: 'mission-status', key: 'closedByPerson' } as const, false)

// Opens a pane only while a surface is attached to draw it. With none (right after a reload, or in a run with no app),
// the app refuses the open and prints a "no surface" line into the transcript; the pane never asks then, so no such
// line shows. A refusal of any other kind is swallowed too: an open is a convenience, never worth a line in the chat.
export async function openPane($: EngineInterface, opts: Parameters<EngineInterface['ui']['open']>[0]): Promise<boolean> {
  const surfaces = await $.session.surfaces().catch(() => [] as readonly string[])
  if (surfaces.length === 0) return false
  return askOpen($, opts)
}

// Asks the app to open a pane whatever the surface list says: the person's own start uses it, since the app
// can show a session while that list is empty. True only when the app draws the pane now: an open it does not draw
// resolves with isPlaced false, and a refusal rejects; both are false here, never thrown.
export function askOpen($: EngineInterface, opts: Parameters<EngineInterface['ui']['open']>[0]): Promise<boolean> {
  return $.ui
    .open(opts)
    .then(opened => opened.isPlaced)
    .catch(() => false)
}

// Opens the progress pane on the pane's own initiative (an agent update, a reload, a goal), unless the person closed
// it: then it stays closed until they open it again. Without this, the next agent update reopened a pane just closed.
export async function openPaneAuto($: EngineInterface, opts: Parameters<EngineInterface['ui']['open']>[0]): Promise<boolean> {
  if ((await read($, closedAtom).catch(() => false)) === true) return false
  if (await liveShows($).catch(() => false)) return false
  return openPane($, opts)
}

// True when the live view (the mission-status-live plugin) shows this session: its mod writes a flag named by the
// session id in its state folder once the page opens, and the service's pid file is there while it runs (it removes
// the file when it stops). The pane then leaves its own opening to the person (/mission-status). File reads, never a
// probe over HTTP, so nothing races the service's start. The folder is found as live/service/state.mjs finds it.
export async function liveShows($: EngineInterface): Promise<boolean> {
  const id = ((await $.session.info()).transcriptPath.split('/').pop() ?? '').replace(/\.jsonl$/, '')
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(id)) return false
  const state = (await $.env.get('XDG_STATE_HOME')) || `${(await $.env.get('HOME')) ?? ''}/.local/state`
  const dir = (await $.env.get('MS_LIVE_HOME')) || `${state}/mission-status-live`
  return (await $.fs.exists(`${dir}/flags/${id}`)) && $.fs.exists(`${dir}/pid`)
}
