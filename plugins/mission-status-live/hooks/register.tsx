import type { EngineInterface, Register } from 'claude-code'

// The adapter mod: in the desktop app it opens the session's live view in the app's browser pane, by itself, once a
// session starts or a surface attaches. It sends the token only to our own service, once its signature names the
// port and pid the service wrote. It never stops the preview server (its id is shared with the person's own tabs)
// and opens its tab once per session. A writer's own run (MS_LIVE_WRITER=1) does nothing (fixed rule 5).

const WAIT_MS = 5000
const OPENED_KEY = 'opened'
const STATE_DIR_NAME = 'mission-status-live'

// The service's state folder, as live/service/state.mjs finds it: MS_LIVE_HOME names it outright.
export function stateDirOf(home: string, xdg: string | undefined, named?: string): string {
  return named || `${xdg || `${home}/.local/state`}/${STATE_DIR_NAME}`
}

// The session id is the transcript file's base name.
export function sessionOf(transcriptPath: string): string | null {
  const id = transcriptPath.split('/').pop()?.replace(/\.jsonl$/, '') ?? ''
  return /^[A-Za-z0-9._-]{1,128}$/.test(id) ? id : null
}

async function readTrim($: EngineInterface, path: string): Promise<string | null> {
  const text = await $.fs.read(path).catch(() => null)
  return typeof text === 'string' ? text.trim() : null
}

// The port and token of our own service, once its signature answers with the port and pid of its files; null after
// WAIT_MS. Another program on the port gets only the signature's GET, with no token.
async function findService($: EngineInterface, dir: string): Promise<{ port: number; token: string } | null> {
  for (const end = Date.now() + WAIT_MS; Date.now() < end; await $.clock.sleep(100)) {
    const port = Number(await readTrim($, `${dir}/port`))
    const pid = Number(await readTrim($, `${dir}/pid`))
    const token = await readTrim($, `${dir}/token`)
    if (!Number.isInteger(port) || port <= 0 || !token) continue
    const sig = await $.http.fetch(`http://127.0.0.1:${port}/.well-known/mission-status`, { timeoutMs: 500 }).catch(() => null)
    try {
      const s = sig?.ok ? (JSON.parse(sig.text) as { name?: string; port?: number; pid?: number }) : null
      if (s?.name === 'mission-status-live' && s.port === port && s.pid === pid) return { port, token }
    } catch {}
  }
  return null
}

let busy = false

async function connect($: EngineInterface, open: boolean): Promise<void> {
  if ((await $.env.get('MS_LIVE_WRITER')) === '1' || busy) return
  busy = true
  try {
    const dir = stateDirOf((await $.env.get('HOME')) ?? '', await $.env.get('XDG_STATE_HOME'), await $.env.get('MS_LIVE_HOME'))
    const found = await findService($, dir)
    if (!found) return
    const session = sessionOf((await $.session.info()).transcriptPath)
    if (!open || !session) return
    const opened = await $.store.get(`${OPENED_KEY}:${session}`).catch(() => undefined)
    if (opened !== undefined && opened !== null) return
    const r = await $.http.fetch(`http://127.0.0.1:${found.port}/v1/open/${encodeURIComponent(session)}`, { method: 'POST', headers: { 'x-ms-token': found.token }, timeoutMs: 1000 })
    const { url } = JSON.parse(r.text) as { url?: string }
    if (!url) return
    await $.tool.call({ tool: 'mcp__Claude_Browser__preview_start', url } as never)
    await $.store.set(`${OPENED_KEY}:${session}`, Date.now())
    // The pane's auto-open guard reads this flag (plugins/mission-status/hooks/surface.ts): it is written only here,
    // once the page shows the session, so a session with no page leaves the pane to open by itself.
    await $.fs.write(`${dir}/flags/${session}`, String(Date.now()))
  } finally {
    busy = false
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const out = await next(e)
    const surface = (e as { surface?: string | null }).surface
    void connect($, surface === 'desktop').catch(() => undefined)
    return out
  })
  on('session.attach', { surface: 'desktop' }, async ($, e, next) => {
    const out = await next(e)
    void connect($, true).catch(() => undefined)
    return out
  }).catch(($, e, next) => (next.called ? undefined : next(e)) as never)
}
