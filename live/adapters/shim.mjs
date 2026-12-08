// The shim (ms-hook) every app but Claude Code runs from its hooks: the app's own hook JSON on stdin becomes one
// NormalizedEvent (the app's folder here maps it), posted to the live service, which it starts when none answers. The
// first event of a session opens the session's page in the system browser, once. It prints `{}` (no action, in every
// app's hook protocol), always exits 0, and returns at once in a writer's own run (fixed rule 5).
// usage: node live/adapters/shim.mjs <codex|gemini|cursor|copilot> [event name] < hook JSON

import { spawn } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isWriterRun } from '../writer/guard.mjs'
import { ensureService } from '../service/start.mjs'
import { ensureDir, readText, stateDir } from '../service/state.mjs'
import * as codex from './codex/map.mjs'
import * as gemini from './gemini/map.mjs'
import * as cursor from './cursor/map.mjs'
import * as copilot from './copilot/map.mjs'

export const MAPPERS = { codex, gemini, cursor, copilot }

// `event` is the event name the hook command passes, for an app whose payload has none (Copilot's camelCase form).
export async function runShim(app, input, event, { env = process.env, spawnServer, openUrl = openInBrowser } = {}) {
  if (isWriterRun(env)) return 'writer'
  if (!Object.hasOwn(MAPPERS, app)) return 'unknown app'
  let hook = null
  try { hook = JSON.parse(input) } catch {}
  const e = hook && typeof hook === 'object' ? MAPPERS[app].map(hook, event) : null
  if (!e) return 'skipped'
  const dir = stateDir(env)
  ensureDir(dir)
  const port = await ensureService(dir, env, spawnServer)
  if (!port) return 'no service'
  const headers = { 'content-type': 'application/json', 'x-ms-token': readText(join(dir, 'token')) ?? '' }
  const base = `http://127.0.0.1:${port}`
  await fetch(`${base}/v1/event`, { method: 'POST', headers, body: JSON.stringify({ v: 1, app, ...e }), signal: AbortSignal.timeout(1000) }).catch(() => undefined)
  // One page per session: the flag (kept 7 days, as the pane's are) says it was opened.
  const flag = join(dir, 'flags', `open-${app}-${e.session}`)
  if (!existsSync(flag)) {
    writeFileSync(flag, String(Date.now()), { mode: 0o600 })
    const opened = await fetch(`${base}/v1/open/${encodeURIComponent(e.session)}`, { method: 'POST', headers, signal: AbortSignal.timeout(1000) }).then(r => r.json()).catch(() => null)
    const url = pageUrl(opened?.url, port)
    if (url) openUrl(url)
  }
  return 'sent'
}

// Only the service's own page link opens: http on 127.0.0.1 at our port, path /s/<session>, one key. The link is
// rebuilt from those checked parts, so nothing else from the reply reaches a command line.
export function pageUrl(raw, port) {
  if (typeof raw !== 'string') return null
  const m = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/s\/([A-Za-z0-9._-]{1,128})\?k=([0-9a-f]{1,128})$/.exec(raw)
  if (!m || Number(m[1]) !== Number(port)) return null
  return `http://127.0.0.1:${Number(m[1])}/s/${encodeURIComponent(m[2])}?k=${m[3]}`
}

// None of these apps has a browser pane a hook can open, so the page opens in the system browser. No shell runs it:
// on Windows the URL handler opens it directly, as `cmd /c start` would parse the link as commands.
function openInBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]]
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [major, minor] = process.versions.node.split('.').map(Number)
  // The service runs the protocol's TypeScript files directly: Node 22.18 or later.
  if (major > 22 || (major === 22 && minor >= 18)) {
    let input = ''
    process.stdin.setEncoding('utf8')
    for await (const c of process.stdin) input += c
    await runShim(process.argv[2], input, process.argv[3]).catch(() => undefined)
  }
  process.stdout.write('{}\n')
  process.exit(0)
}
