// Runs a writer: builds its prompt, runs the app's own CLI with MS_LIVE_WRITER=1 (so no hook of the writer's run
// starts a view or another writer), parses and checks the answer. A run past 90 s is stopped and its result dropped.
// No token is read: the CLI uses its own sign-in.

import { spawn } from 'node:child_process'
import { writerEnv } from './guard.mjs'
import { buildPrompt } from './prompts.mjs'
import { checkResult } from './validate.mjs'

export const RUN_LIMIT_MS = 90_000
const MAX_OUTPUT = 512 * 1024

// The prompt goes on standard input. Only the Claude command is checked; the other two follow their docs.
export const CLI = {
  claude: ['claude', '-p', '--output-format', 'text'],
  codex: ['codex', 'exec', '-'],
  gemini: ['gemini', '-p', 'Follow the instructions on standard input.'],
}

// Resolves { ok: true, text } or { ok: false, error }; never rejects.
export function runCli(prompt, { app = 'claude', command = CLI[app], cwd, env = process.env, limitMs = RUN_LIMIT_MS } = {}) {
  return new Promise(resolve => {
    if (!command) return resolve({ ok: false, error: `no writer command for app ${app}` })
    const child = spawn(command[0], command.slice(1), { cwd, env: writerEnv(env), stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    let done = false
    const finish = r => { if (!done) { done = true; clearTimeout(timer); resolve(r) } }
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish({ ok: false, error: `the writer ran past ${limitMs} ms; its result is dropped` }) }, limitMs)
    child.stdout.on('data', d => { if (out.length < MAX_OUTPUT) out += d })
    child.stderr.on('data', d => { if (err.length < 4096) err += d })
    child.on('error', e => finish({ ok: false, error: `the writer did not start: ${e.message}` }))
    child.on('close', code => finish(code === 0 ? { ok: true, text: out } : { ok: false, error: `the writer exited ${code}: ${err.trim().split('\n').pop() ?? ''}` }))
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
  })
}

// The first JSON object in a model's answer, with or without a code fence around it.
export function parseJson(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end < start) return null
  try { return JSON.parse(text.slice(start, end + 1)) } catch { return null }
}

// One writer run for a WriterRequest. Resolves { ok: true, result } (a checked WriterResult) or { ok: false, error },
// in which case the caller keeps the last good view and logs the error. A checked compose result is saved to the
// template store when one is given.
export async function runWriter(request, { store = null, extra = null, run = runCli, cli = {}, componentCheck } = {}) {
  const templates = store ? await store.list() : Object.values(request.view.templates ?? {})
  const answer = await run(buildPrompt(request, { templates, extra }), { app: request.app, ...cli })
  if (!answer.ok) return answer
  const parsed = parseJson(answer.text)
  if (!parsed) return { ok: false, error: 'the writer answered with no JSON object' }
  const checked = checkResult(parsed, request.kind, { componentCheck })
  if (!checked.ok || checked.result.kind !== 'compose' || !store) return checked
  const saved = await store.save(checked.result.template)
  return saved.ok ? checked : { ok: false, error: saved.error }
}
