// The adapters: a Codex, Gemini CLI, Cursor or Copilot CLI hook runs the shim, which maps the app's own hook JSON to
// one NormalizedEvent, starts the service when none answers, posts the event and opens the session's page once.
// usage: node --test live/adapters/adapters.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { COVERAGE } from '../protocol/events.ts'
import { startService } from '../service/server.mjs'
import { MAPPERS, runShim, pageUrl } from './shim.mjs'

const HERE = new URL('./', import.meta.url).pathname
const APPS = ['codex', 'gemini', 'cursor', 'copilot']

// One payload per app, shaped as each app's hook reference documents it.
const SAMPLES = {
  codex: [
    [{ hook_event_name: 'SessionStart', session_id: 'cx-1', cwd: '/w', transcript_path: '/t/cx-1.jsonl', source: 'startup' }, { kind: 'session.start', cwd: '/w', transcript: '/t/cx-1.jsonl' }],
    [{ hook_event_name: 'PreToolUse', session_id: 'cx-1', cwd: '/w', tool_name: 'Bash', tool_use_id: 'c1', tool_input: { command: 'ls' } }, { kind: 'tool.pre', tool: 'Bash', ref: 'c1', input: { command: 'ls' } }],
    [{ hook_event_name: 'PostToolUse', session_id: 'cx-1', tool_name: 'Bash', tool_use_id: 'c1', tool_input: { command: 'ls' }, tool_response: 'a b' }, { kind: 'tool.post', output: 'a b' }],
    [{ hook_event_name: 'Stop', session_id: 'cx-1', stop_hook_active: false }, { kind: 'turn.end' }],
  ],
  gemini: [
    [{ hook_event_name: 'BeforeAgent', session_id: 'gm-1', cwd: '/w', transcript_path: '/t/gm.json', prompt: 'fix it' }, { kind: 'prompt', input: 'fix it' }],
    [{ hook_event_name: 'BeforeTool', session_id: 'gm-1', tool_name: 'run_shell_command', tool_input: { command: 'ls' } }, { kind: 'tool.pre', tool: 'run_shell_command' }],
    [{ hook_event_name: 'AfterTool', session_id: 'gm-1', tool_name: 'run_shell_command', tool_input: {}, tool_response: { llmContent: '', error: 'exit 1' } }, { kind: 'tool.fail', output: 'exit 1' }],
    [{ hook_event_name: 'AfterAgent', session_id: 'gm-1', prompt: 'fix it', prompt_response: 'done' }, { kind: 'turn.end' }],
  ],
  cursor: [
    [{ hook_event_name: 'beforeSubmitPrompt', conversation_id: 'cu-1', generation_id: 'g1', workspace_roots: ['/w'], prompt: 'hi', attachments: [] }, { kind: 'prompt', cwd: '/w', input: 'hi' }],
    [{ hook_event_name: 'beforeShellExecution', conversation_id: 'cu-1', command: 'ls', cwd: '' , workspace_roots: ['/w'] }, { kind: 'tool.pre', tool: 'Shell', input: { command: 'ls' }, cwd: '/w' }],
    [{ hook_event_name: 'beforeMCPExecution', conversation_id: 'cu-1', server: 's', tool_name: 'q', tool_input: '{"a":1}' }, { kind: 'tool.pre', tool: 'q', input: { a: 1 } }],
    [{ hook_event_name: 'beforeReadFile', conversation_id: 'cu-1', file_path: '/w/a.txt', content: 'the whole file' }, { kind: 'tool.pre', tool: 'Read', input: { file_path: '/w/a.txt' } }],
    [{ hook_event_name: 'stop', conversation_id: 'cu-1', status: 'completed' }, { kind: 'turn.end' }],
  ],
  copilot: [
    // The camelCase form has no event name in its payload: the hook command passes it.
    [{ sessionId: 'cp-1', timestamp: 1, cwd: '/w', source: 'new' }, { kind: 'session.start', cwd: '/w' }, 'sessionStart'],
    [{ sessionId: 'cp-1', cwd: '/w', toolName: 'bash', toolArgs: '{"command":"ls"}' }, { kind: 'tool.pre', tool: 'bash', input: { command: 'ls' } }, 'preToolUse'],
    [{ hook_event_name: 'PostToolUseFailure', session_id: 'cp-1', tool_name: 'bash', tool_input: {}, error: 'boom' }, { kind: 'tool.fail', output: 'boom' }],
    [{ sessionId: 'cp-1', stopReason: 'end_turn' }, { kind: 'turn.end' }, 'agentStop'],
  ],
}

test('each app maps its documented hook payloads to the shared event kinds', () => {
  for (const app of APPS) {
    for (const [hook, want, name] of SAMPLES[app]) {
      const e = MAPPERS[app].map(hook, name)
      assert.ok(e, `${app} ${name ?? hook.hook_event_name}`)
      for (const [k, v] of Object.entries(want)) assert.deepEqual(e[k], v, `${app} ${name ?? hook.hook_event_name}: ${k}`)
    }
    assert.equal(MAPPERS[app].map({ hook_event_name: 'NoSuchEvent', session_id: 'x' }), null, `${app}: an unknown event is skipped`)
  }
  assert.equal(MAPPERS.codex.map({ hook_event_name: 'Stop', session_id: '../etc' }), null, 'a session id that is not a plain name is refused')
  assert.equal(MAPPERS.cursor.map(SAMPLES.cursor[3][0]).input.content, undefined, 'a read file\'s content is never sent')
})

test('each app\'s coverage in events.ts names exactly the kinds its mapper can give, and what it lacks', () => {
  const all = ['session.start', 'session.end', 'prompt', 'tool.pre', 'tool.post', 'tool.fail', 'turn.end', 'subagent.start', 'subagent.stop', 'task.created', 'task.done', 'compact', 'notify']
  for (const app of APPS) {
    const gives = [...new Set([...Object.values(MAPPERS[app].KINDS), ...Object.values(MAPPERS[app].FAIL_KINDS ?? {})])].sort()
    const c = COVERAGE[app]
    assert.deepEqual([...c.gives].sort(), gives, `${app}: gives`)
    assert.deepEqual([...c.lacks].sort(), all.filter(k => !gives.includes(k)).sort(), `${app}: lacks`)
    assert.equal(typeof c.verified, 'boolean')
    assert.ok(c.verified || c.note.length > 0, `${app}: an unverified app says why`)
  }
})

test('each app\'s hook config runs the shim for every event its mapper knows, and never holds the agent long', () => {
  const read = name => JSON.parse(readFileSync(join(HERE, name), 'utf8'))
  const commands = (config, app) => Object.entries(config.hooks).map(([event, list]) => [event, list.flatMap(g => g.hooks ?? [g])])
  for (const [app, file] of [['codex', 'codex/hooks.json'], ['gemini', 'gemini/settings.json'], ['cursor', 'cursor/hooks.json'], ['copilot', 'copilot/hooks.json']]) {
    const config = read(file)
    const events = commands(config, app)
    assert.deepEqual(events.map(([e]) => e).sort(), Object.keys(MAPPERS[app].KINDS).filter(e => app !== 'copilot' || /^[a-z]/.test(e)).sort(), `${app}: one hook per mapped event`)
    for (const [event, hooks] of events) {
      for (const h of hooks) {
        const cmd = h.command ?? h.bash
        assert.match(cmd, new RegExp(`live/adapters/shim\\.mjs ${app}${app === 'copilot' ? ` ${event}` : ''}$`), `${app} ${event}`)
        const seconds = h.timeoutSec ?? (app === 'gemini' ? h.timeout / 1000 : h.timeout)
        if (app !== 'cursor') assert.ok(seconds > 0 && seconds <= 5, `${app} ${event}: timeout`)
      }
    }
  }
})

test('the shim starts the service, posts each event, and opens the session\'s page once', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  let s = null
  t.after(async () => { await s?.stop(); rmSync(dir, { recursive: true, force: true }) })
  const opened = []
  const options = { env: { MS_LIVE_HOME: dir }, spawnServer: () => { startService({ dir, ports: [0, 0] }).then(x => (s = x)) }, openUrl: url => opened.push(url) }
  for (const app of APPS) {
    for (const [hook, , name] of SAMPLES[app]) assert.equal(await runShim(app, JSON.stringify(hook), name, options), 'sent', app)
  }
  await new Promise(r => setTimeout(r, 100))
  const sessions = readdirSync(join(dir, 'sessions')).sort()
  assert.deepEqual(sessions, ['codex-cx-1', 'copilot-cp-1', 'cursor-cu-1', 'gemini-gm-1'])
  for (const [app, sample] of Object.entries(SAMPLES)) {
    const log = readFileSync(join(dir, 'sessions', sessions.find(n => n.startsWith(app)), 'events.jsonl'), 'utf8').trim().split('\n')
    assert.equal(log.length, sample.length, app)
    assert.equal(JSON.parse(log[0]).app, app)
  }
  assert.equal(opened.length, 4, 'one page per session')
  for (const url of opened) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/s\/[a-z]{2}-1\?k=[0-9a-f]+$/)
})

test('in a writer run the shim returns at once: no service, no event, no page', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let spawned = 0
  const opened = []
  const r = await runShim('codex', JSON.stringify(SAMPLES.codex[0][0]), undefined, { env: { MS_LIVE_HOME: dir, MS_LIVE_WRITER: '1' }, spawnServer: () => spawned++, openUrl: u => opened.push(u) })
  assert.equal(r, 'writer')
  assert.equal(spawned, 0)
  assert.deepEqual(opened, [])
  assert.equal(existsSync(join(dir, 'sessions')), false)
})

test('the shim skips an unknown app, bad JSON and an event it does not map, without starting anything', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let spawned = 0
  const options = { env: { MS_LIVE_HOME: dir }, spawnServer: () => spawned++, openUrl: () => {} }
  assert.equal(await runShim('claude', '{}', undefined, options), 'unknown app')
  assert.equal(await runShim('codex', 'not json', undefined, options), 'skipped')
  assert.equal(await runShim('gemini', JSON.stringify({ hook_event_name: 'BeforeModel', session_id: 'g' }), undefined, options), 'skipped')
  assert.equal(spawned, 0)
})

test('only the service page link at our port opens; anything else from the reply is dropped', () => {
  assert.equal(pageUrl('http://127.0.0.1:47800/s/cx-1?k=ab12', 47800), 'http://127.0.0.1:47800/s/cx-1?k=ab12')
  for (const bad of ['http://127.0.0.1:47801/s/cx-1?k=ab12', 'https://127.0.0.1:47800/s/cx-1?k=ab12', 'http://evil.test:47800/s/cx-1?k=ab12',
    'http://127.0.0.1:47800/s/cx-1?k=ab12&calc', 'http://127.0.0.1:47800/s/a&b?k=ab', 'file:///etc/passwd', 42, null]) {
    assert.equal(pageUrl(bad, 47800), null, String(bad))
  }
})

test('a tool is marked verified only when its note no longer says it was not run, and an unverified one still says so', () => {
  for (const [app, c] of Object.entries(COVERAGE)) {
    const notRun = /not yet run/i.test(c.note)
    if (c.verified) assert.equal(notRun, false, `${app} is verified but its note says it was not run`)
    else assert.equal(notRun, true, `${app} is not verified, so its note must say it was not run`)
  }
})
