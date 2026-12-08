// What every app's mapper shares: one hook payload and its event name become the fields of a NormalizedEvent
// (live/protocol/events.ts). The shim adds `v` and `app`; the service stamps the time, redacts and cuts at ingest.

const SESSION_ID = /^[A-Za-z0-9._-]{1,128}$/
const text = v => (typeof v === 'string' && v !== '' ? v : null)

// A tool's arguments given as JSON text (Cursor's MCP calls, Copilot's toolArgs) become the value they hold.
export function parsed(v) {
  if (typeof v !== 'string') return v
  try { return JSON.parse(v) } catch { return v }
}

// `kinds` maps the app's event names to the shared kinds; `fields` holds what the app's payload gives.
// Returns null for an event the app maps to nothing or a session id that is not a plain name.
export function event(kinds, name, { session, cwd, transcript, tool, input, output, ref }) {
  const kind = kinds[name]
  if (!kind || typeof session !== 'string' || !SESSION_ID.test(session)) return null
  const e = { session, kind, cwd: text(cwd), transcript: text(transcript), source: name }
  if (text(tool)) e.tool = tool
  if (input !== undefined && input !== null) e.input = input
  if (output !== undefined && output !== null) e.output = output
  if (text(ref)) e.ref = ref
  return e
}
