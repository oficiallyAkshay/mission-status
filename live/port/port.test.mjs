// Pane parity: the update line, the restart of an older service, and the parity table's own check.
// usage: node --test live/port/port.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:http'
import { isNewer, UPDATED_SHOWN_MS, updateLine } from './update.mjs'
import { startService } from '../service/server.mjs'
import { startHook } from '../service/start.mjs'

const HERE = new URL('./', import.meta.url).pathname
const LIVE = new URL('../', import.meta.url).pathname

test('update: "Updated to" shows for a minute after a start on a newer version', async t => {
  assert.equal(updateLine({ running: '0.2.0', last: '0.1.9', installed: null, startedAt: 0, now: UPDATED_SHOWN_MS - 1 }), 'Updated to 0.2.0')
  assert.equal(updateLine({ running: '0.2.0', last: '0.1.9', installed: null, startedAt: 0, now: UPDATED_SHOWN_MS }), null)
  assert.equal(updateLine({ running: '0.2.0', last: '0.2.0', installed: null, startedAt: 0, now: 1 }), null)
  assert.equal(updateLine({ running: '0.2.0', last: null, installed: null, startedAt: 0, now: 1 }), null)
  assert.ok(isNewer('0.10.0', '0.9.9') && !isNewer('0.2', '0.2.0') && !isNewer(null, '0.1.0'))
  // The service reads the version it ran before and puts the line in each session's view.
  const dir = mkdtempSync(join(tmpdir(), 'ms-port-'))
  writeFileSync(join(dir, 'version'), '0.1.0')
  const s = await startService({ dir, ports: [0, 0], version: '0.2.0', tickMs: 60_000, gh: async () => '{}' })
  t.after(async () => { await s.stop(); rmSync(dir, { recursive: true, force: true }) })
  await fetch(`http://127.0.0.1:${s.port}/v1/hook/claude`, { method: 'POST', headers: { 'x-ms-token': s.token }, body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'u1', prompt: 'hi' }) })
  for (let i = 0; i < 100 && !s.sessions.get('u1'); i++) await new Promise(r => setTimeout(r, 10))
  // Only a watched session is ticked: a page opens on it.
  const page = await holdStream(s, 'u1')
  t.after(() => page.destroy())
  s.tick()
  assert.equal(s.sessions.get('u1').view.session.updateLine, 'Updated to 0.2.0')
  assert.equal(readFileSync(join(dir, 'version'), 'utf8'), '0.2.0')
})

// Holds a page stream open on a session, as the page does.
function holdStream(s, session) {
  return new Promise(resolve => {
    const req = request({ host: '127.0.0.1', port: s.port, path: `/v1/stream/${session}`, headers: { host: `127.0.0.1:${s.port}`, 'x-ms-token': s.token } }, res => { res.once('data', () => resolve(req)) })
    req.end()
  })
}

test('update: a newer copy restarts an idle service, or the line says it waits', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-port-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let old = await startService({ dir, ports: [0, 0], version: '0.1.0', tickMs: 60_000 })
  t.after(async () => { await old?.stop() })
  const hook = JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'r1' })
  // A page is open: the old service stays, and its update line names the waiting version.
  await fetch(`http://127.0.0.1:${old.port}/v1/hook/claude`, { method: 'POST', headers: { 'x-ms-token': old.token }, body: hook })
  for (let i = 0; i < 100 && !old.sessions.get('r1'); i++) await new Promise(r => setTimeout(r, 10))
  const page = await holdStream(old, 'r1')
  let spawned = 0
  await startHook(hook, { env: { MS_LIVE_HOME: dir }, version: '0.2.0', spawnServer: () => spawned++ })
  assert.equal(spawned, 0)
  assert.equal(readFileSync(join(dir, 'installed'), 'utf8'), '0.2.0')
  old.tick()
  assert.equal(old.sessions.get('r1').view.session.updateLine, 'Version 0.2.0 is installed. It starts at the next session start while no live view is open.')
  // No page: the old service stops and the new copy starts its own.
  page.destroy()
  for (let i = 0; i < 100 && [...old.sessions.values()].some(x => x.clients.size); i++) await new Promise(r => setTimeout(r, 10))
  let fresh = null
  await startHook(hook, { env: { MS_LIVE_HOME: dir }, version: '0.2.0', spawnServer: () => { startService({ dir, ports: [0, 0], version: '0.2.0', tickMs: 60_000 }).then(x => (fresh = x)) } })
  t.after(async () => { await fresh?.stop() })
  assert.ok(fresh, 'the new copy started its service')
  old = null
  const sig = await (await fetch(`http://127.0.0.1:${fresh.port}/.well-known/mission-status`)).json()
  assert.equal(sig.version, '0.2.0')
})

// The parity table: every WS5 row has a status, each met row names a test that exists, and none is 'not built yet'.
test('parity: every WS5 row has a status, each met row names a test that exists, and no row waits on a build', () => {
  const rows = readFileSync(join(HERE, 'parity.md'), 'utf8').split('\n').filter(l => /^\| (?!Area|---)/.test(l))
    .map(l => l.split('|').slice(1, -1).map(c => c.trim()))
    .map(([area, pane, live, owner, status, testName]) => ({ area, pane, live, owner, status, testName }))
  const mine = rows.filter(r => r.owner === 'WS5')
  assert.ok(mine.length >= 30, `only ${mine.length} WS5 rows`)
  const tests = ['tabs/prs/prs.test.mjs', 'tabs/watches/watches.test.mjs', 'port/port.test.mjs'].map(f => readFileSync(join(LIVE, f), 'utf8')).join('\n')
  for (const r of mine) {
    assert.ok(['met', 'dropped', 'does not apply'].includes(r.status), `${r.area}: ${r.pane} has no status`)
    if (r.status === 'met') assert.ok(tests.includes(`'${r.testName.replaceAll("'", "\\'")}'`), `${r.area}: ${r.pane} names a missing test: ${r.testName}`)
    else assert.ok(r.live.length > 20, `${r.area}: ${r.pane} gives no reason`)
  }
  for (const r of rows.filter(r => r.status)) assert.doesNotMatch(r.live, /not built yet/i, `${r.area}: ${r.pane} is not built yet: build it, or drop it for a reason`)
  for (const area of ['PRs', 'Watches', 'Update line', 'Onboarding']) assert.ok(mine.some(r => r.area === area), `no ${area} rows`)
  assert.ok(rows.some(r => r.owner === 'WS4' && r.area === 'Progress'), 'the Progress rows are handed to WS4')
  assert.ok(readdirSync(HERE).includes('update.mjs'))
})
