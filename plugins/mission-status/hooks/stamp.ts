import { atom, read } from 'claude-code'
import type { EngineInterface } from 'claude-code'
import { readInstall } from './update'

// The build stamp of a development copy. Empty here and in every release; scripts/sync-dev.sh fills it in the copied file.
// Code that carries its own stamp cannot claim a build that did not load.
export const COMMIT: string = ''

// Test seam: nothing writes it; a test answers its read to stand for a stamped copy (the test loads no copied files).
const testCommit = atom({ plugin: 'mission-status', key: 'testCommit' } as const, null as string | null)
async function commitOf($: EngineInterface): Promise<string> {
  return (await read($, testCommit).catch(() => null)) ?? COMMIT
}
// The version this load found in its manifest; a later copy over the files does not change what this code says.
let version: Promise<string> | null = null

function versionOf($: EngineInterface): Promise<string> {
  return (version ??= readInstall($).then(x => x.version))
}

// What the pane shows of a stamped copy; null in a release.
export async function stampText($: EngineInterface): Promise<string | null> {
  const commit = await commitOf($)
  return commit === '' ? null : `Dev build ${await versionOf($)} · ${commit.slice(0, 7)}`
}

// The record scripts/sync-dev.sh --read-back reads: one small file per session, named by the dev-mods session folder
// that holds this copy. Nothing in it is sent, and no path is in it.
async function write($: EngineInterface, value: Record<string, string>): Promise<void> {
  const home = (await $.env.get('HOME')) ?? ''
  const folder = $.plugin.root.split('/').filter(Boolean).at(-2) ?? ''
  if (home !== '' && folder !== '') await $.fs.write(`${home}/.claude/mission-status/loaded-${folder}.json`, `${JSON.stringify(value)}\n`)
}

// At each load: a stamped copy says which build it is.
export async function recordStamp($: EngineInterface): Promise<void> {
  const commit = await commitOf($)
  if (commit === '') return
  version = null
  await write($, { version: await versionOf($), commit })
}

// The session ends: its record goes, so a resumed session that loads no copy has none. A /clear or a resume in place
// keeps the loaded code, and no session.start follows a /clear.
export async function endStamp($: EngineInterface, reason: string): Promise<void> {
  if (reason !== 'clear' && reason !== 'resume' && (await commitOf($)) !== '') await write($, {})
}
