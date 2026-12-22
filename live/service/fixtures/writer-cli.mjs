// A stand-in for the app's CLI in the writer runs of the service tests. Each run adds a line with its writer kind to
// STUB_RUN_LOG. With STUB_HOOKS set, it first fires the live plugin's real hooks as a real CLI run would: a session
// start of its own session, and a turn end for the session it writes for. A Timeline run answers one entry for each
// event in its prompt, each with a verb; a Current run answers one new Checklist
// card with a column of its own.
import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

let prompt = ''
for await (const chunk of process.stdin) prompt += chunk
const kind = /"kind":"(timeline|current)"/.exec(prompt)[1]
appendFileSync(process.env.STUB_RUN_LOG, `${kind}\n`)
const events = JSON.parse(/New events:\n(.*)/.exec(prompt)[1])
if (process.env.STUB_HOOKS) {
  const start = fileURLToPath(new URL('../start.mjs', import.meta.url))
  const fire = (args, hook) => spawnSync(process.execPath, [start, ...args], { input: JSON.stringify(hook), env: process.env })
  fire([], { hook_event_name: 'SessionStart', session_id: 'writer-own', cwd: '/w', transcript_path: '/t/writer-own.jsonl' })
  fire(['post'], { hook_event_name: 'Stop', session_id: process.env.STUB_HOOKS, cwd: '/w', transcript_path: '/t/x.jsonl' })
}
if (kind === 'current') {
  const card = { id: 'tests-pass', title: 'The test suite passes', status: 'running', shape: 'Checklist', columns: [{ id: 'reviewer', label: 'Reviewer' }], rows: [{ id: 'unit', label: 'Unit tests', status: 'done', since: null, note: null, cells: { reviewer: 'reviewer-1' } }], source: null, gate: null, openedAt: 1, updatedAt: 1 }
  process.stdout.write(JSON.stringify({ kind: 'current', outcomes: [card], closed: [] }))
} else {
  const VERB = { prompt: 'Brief', 'tool.pre': 'Build', 'tool.post': 'Result', 'turn.end': 'Wrap up' }
  const append = events.map(e => ({ id: `${e.kind}-${e.ref ?? e.at}`, verb: VERB[e.kind] ?? 'Monitor', title: `${e.kind} ${e.tool ?? ''}`.trim(), at: e.at, tally: null, items: [] }))
  process.stdout.write(JSON.stringify({ kind: 'timeline', append }))
}
