// Ingest: an app's own hook JSON becomes one NormalizedEvent (live/protocol/events.ts), redacted and cut to size
// before anything is written or streamed (live/protocol/api.ts). Deterministic; no model.

const SECRET_KEY = /token|secret|password|passwd|api[_-]?key|authorization|cookie/i
const SECRET_TEXT = /\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|gh[ousr]_[A-Za-z0-9]{8,}|xox[a-z]-[A-Za-z0-9-]{8,}|AKIA[A-Z0-9]{12,})|[A-Za-z0-9+/_-]{33,}={0,2}/g
export const INPUT_LIMIT = 16 * 1024
export const OUTPUT_LIMIT = 4 * 1024
// The most one stored event takes: past it each text field is cut, so one event never fills a session's log.
export const EVENT_LIMIT = 32 * 1024
const FIELD_LIMIT = 1024

// A long run counts as a key only with digits and letters both, and with no path separator unless it is base64
// padded: a long path or a long word stays.
const keyShaped = m => (/^(?:sk-|ghp_|gh[ousr]_|xox|AKIA)/.test(m) || (/\d/.test(m) && /[A-Za-z]/.test(m) && (!m.includes('/') || m.endsWith('='))) ? '[redacted]' : m)

// Values of secret-named keys and key-shaped strings become "[redacted]", at any depth.
export function redact(value, key = '') {
  if (SECRET_KEY.test(key) && value !== null && value !== undefined) return '[redacted]'
  if (typeof value === 'string') return value.replace(SECRET_TEXT, keyShaped)
  if (Array.isArray(value)) return value.map(v => redact(v))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, k)]))
  return value
}

// A value cut to `limit` bytes of its JSON: strings keep their head, anything larger becomes its cut JSON text.
export function cut(value, limit) {
  if (value === undefined) return undefined
  const json = JSON.stringify(value) ?? ''
  if (Buffer.byteLength(json) <= limit) return value
  const text = typeof value === 'string' ? value : json
  return `${Buffer.from(text).subarray(0, limit - 16).toString('utf8').replace(/�$/, '')}… [cut]`
}

// Claude Code's hook event names, mapped to the shared kinds.
const CLAUDE_KINDS = {
  SessionStart: 'session.start',
  SessionEnd: 'session.end',
  UserPromptSubmit: 'prompt',
  PreToolUse: 'tool.pre',
  PostToolUse: 'tool.post',
  PostToolUseFailure: 'tool.fail',
  Stop: 'turn.end',
  SubagentStart: 'subagent.start',
  SubagentStop: 'subagent.stop',
  TaskCreated: 'task.created',
  TaskCompleted: 'task.done',
  PreCompact: 'compact',
  Notification: 'notify',
}

// One Claude hook payload → a NormalizedEvent, or null when it is not one we know. `ref` holds the tool call's id
// for tool events, and the subagent's or task's id for theirs.
export function fromClaude(hook, now = Date.now()) {
  if (!hook || typeof hook !== 'object') return null
  const kind = CLAUDE_KINDS[hook.hook_event_name]
  const session = typeof hook.session_id === 'string' ? hook.session_id : ''
  if (!kind || !/^[A-Za-z0-9._-]{1,128}$/.test(session)) return null
  const event = {
    v: 1,
    app: 'claude',
    session,
    kind,
    at: now,
    cwd: typeof hook.cwd === 'string' ? hook.cwd : null,
    transcript: typeof hook.transcript_path === 'string' ? hook.transcript_path : null,
    source: hook.hook_event_name,
  }
  if (typeof hook.tool_name === 'string') event.tool = hook.tool_name
  const input = hook.tool_input ?? (kind === 'prompt' ? hook.prompt : kind === 'notify' ? hook.message : undefined)
  if (input !== undefined) event.input = cut(redact(input), INPUT_LIMIT)
  const output = hook.tool_response ?? hook.error
  if (output !== undefined) event.output = cut(redact(output), OUTPUT_LIMIT)
  const ref = hook.tool_use_id ?? hook.agent_id ?? hook.task_id
  if (typeof ref === 'string') event.ref = ref
  return event
}

const KINDS = new Set(Object.values(CLAUDE_KINDS))
const APPS = new Set(['claude', 'codex', 'gemini', 'cursor', 'copilot'])

// A NormalizedEvent sent already mapped (POST /v1/event): checked, stamped, and redacted again here.
export function checkEvent(e, now = Date.now()) {
  if (!e || e.v !== 1 || !APPS.has(e.app) || !KINDS.has(e.kind) || !/^[A-Za-z0-9._-]{1,128}$/.test(String(e.session))) return null
  const event = { v: 1, app: e.app, session: e.session, kind: e.kind, at: Number.isFinite(e.at) ? e.at : now, cwd: typeof e.cwd === 'string' ? e.cwd : null, transcript: typeof e.transcript === 'string' ? e.transcript : null, source: String(e.source ?? e.kind) }
  if (typeof e.tool === 'string') event.tool = e.tool
  if (e.input !== undefined) event.input = cut(redact(e.input), INPUT_LIMIT)
  if (e.output !== undefined) event.output = cut(redact(e.output), OUTPUT_LIMIT)
  if (typeof e.ref === 'string') event.ref = e.ref
  return event
}

// An event within EVENT_LIMIT bytes of JSON: an event past it keeps its kind, time and ids, with each text cut.
export function capEvent(e) {
  if (Buffer.byteLength(JSON.stringify(e)) <= EVENT_LIMIT) return e
  const out = { ...e }
  for (const k of ['cwd', 'transcript', 'source', 'tool', 'ref']) if (typeof out[k] === 'string') out[k] = cut(out[k], FIELD_LIMIT)
  for (const k of ['input', 'output']) if (out[k] !== undefined) out[k] = cut(out[k], EVENT_LIMIT / 4)
  return out
}
