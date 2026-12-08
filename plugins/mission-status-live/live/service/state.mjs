// The service's state folder (live/protocol/api.ts): mode 0700 under the user's own state folder, never a
// repository. It holds the exclusive lock, the port, the pid, the token, each session's event log, the service log
// and the flags the pane reads. Everything older than 7 days goes.

import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { STATE_DIR_NAME } from '../protocol/api.ts'

export const KEEP_MS = 7 * 24 * 3600 * 1000

// MS_LIVE_HOME names the folder outright (tests); else $XDG_STATE_HOME or ~/.local/state.
export function stateDir(env = process.env) {
  if (env.MS_LIVE_HOME) return env.MS_LIVE_HOME
  return join(env.XDG_STATE_HOME || join(env.HOME || homedir(), '.local', 'state'), STATE_DIR_NAME)
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  for (const sub of ['sessions', 'logs', 'flags']) mkdirSync(join(dir, sub), { recursive: true, mode: 0o700 })
}

export const readText = path => { try { return readFileSync(path, 'utf8').trim() } catch { return null } }

const alive = pid => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }

// Takes the exclusive lock, or returns null when a live process holds it. A lock left by a dead process is taken over.
export function takeLock(dir) {
  const path = join(dir, 'lock')
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, 'wx', 0o600)
      writeFileSync(fd, String(process.pid))
      closeSync(fd)
      return { release: () => { if (readText(path) === String(process.pid)) rmSync(path, { force: true }) } }
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      const holder = Number(readText(path))
      if (Number.isInteger(holder) && holder > 0 && alive(holder)) return null
      rmSync(path, { force: true })
    }
  }
  return null
}

// The token survives a restart, so a session's hooks keep working; a missing or malformed one is made anew.
export function loadToken(dir) {
  const path = join(dir, 'token')
  const have = readText(path)
  if (have && /^[0-9a-f]{64}$/.test(have)) return have
  const token = randomBytes(32).toString('hex')
  writeFileSync(path, token, { mode: 0o600 })
  chmodSync(path, 0o600)
  return token
}

// A folder's last change is its newest file's: appending to a file leaves the folder's own time alone.
function newest(path) {
  const st = statSync(path)
  if (!st.isDirectory()) return st.mtimeMs
  return Math.max(st.mtimeMs, ...readdirSync(path).map(n => statSync(join(path, n)).mtimeMs))
}

// Removes session folders, logs and flags untouched for 7 days.
export function prune(dir, now = Date.now()) {
  let removed = 0
  for (const sub of ['sessions', 'logs', 'flags']) {
    const root = join(dir, sub)
    if (!existsSync(root)) continue
    for (const name of readdirSync(root)) {
      const path = join(root, name)
      let mtime
      try { mtime = newest(path) } catch { continue }
      if (now - mtime > KEEP_MS) { rmSync(path, { recursive: true, force: true }); removed++ }
    }
  }
  return removed
}
