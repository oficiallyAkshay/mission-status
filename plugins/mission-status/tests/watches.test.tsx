import { expect, mock, test } from 'claude-code/testing'
import { watchRows } from '../hooks/watches'
import { type Job } from '../types'
import { PANE, send } from './fixtures'

// A watch job's output, read by the 5 s poll: a job that ends before the next poll keeps the result it printed, and
// a line longer than one read never stalls the reading.

const OUT = '/tmp/bjob0001.output'
// A session with one background job; its output file is what the test writes. ASCII only, so a byte is a character.
const boot = async ($: any, on: any, saved: Record<string, unknown> = {}, command = 'make build', live: unknown = undefined) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const store = new Map<string, unknown>(Object.entries(saved))
  on('store.get', (_: unknown, e: { key: string }) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => (store.set(e.key, JSON.parse(JSON.stringify(e.value))), { value: undefined }))
  on('store.delete', (_: unknown, e: { key: string }) => (store.delete(e.key), { value: undefined }))
  on('store.keys', () => ({ value: [...store.keys()] }))
  const file = { text: '' }
  const jobs = { value: [] as Job[] }
  const panels = { value: [] as any[] }
  // Each write of the pane's clock is one redraw.
  const ticks = { n: 0 }
  if (live !== undefined) on('state.get', { plugin: 'mission-status', key: 'live' }, () => ({ value: { value: { shape: 'live', value: live }, version: 1 } }))
  on('state.set', (_: unknown, e: { plugin: string; key: string; value: unknown }, next: any) => {
    const v = e.value as any
    const plain = v !== null && typeof v === 'object' && !Array.isArray(v) && 'value' in v ? v.value : v
    if (e.plugin === 'mission-status' && e.key === 'jobs') jobs.value = plain
    if (e.plugin === 'mission-status' && e.key === 'panels') panels.value = plain
    if (e.plugin === 'mission-status' && e.key === 'now') ticks.n++
    return next(e)
  })
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'mission-status' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('classic.Stop', () => ({}))
  on('tool.call', { tool: 'Bash' }, () => ({ result: `Command running in background with ID: bjob0001. Output is being written to: ${OUT}` }))
  on('tool.call', { tool: 'TaskStop' }, () => ({ result: 'stopped' }))
  on('fs.read', (_: unknown, e: { path: string; offset?: number; length?: number }) => {
    const at = e.offset ?? 0
    return { value: e.path === OUT ? file.text.slice(at, at + (e.length ?? file.text.length)) : '' }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'mission-status', args: '' } as never)
  await $.tool.call({ tool: 'Bash', command, description: 'Build', run_in_background: true } as never)
  // The first poll finds the file empty.
  await clock.advance(5_000)
  await clock.settle()
  const row = () => watchRows({ jobs: jobs.value, helpers: [], agent: [], items: [], wakeups: [], at: 2_000_000 }).find(r => r.id === 'job-bjob0001')
  return { clock, file, jobs, panels, row, store, ticks }
}

const ENDS: [string, ($: any) => Promise<unknown>][] = [
  ['its completed notification', $ => $.prompt.submit({ text: '<task-notification><task-id>bjob0001</task-id><status>completed</status></task-notification>' } as never).catch(() => undefined)],
  ['the turn-end job list', $ => $.classic.Stop({ stop_hook_active: false, background_tasks: [] } as never).catch(() => undefined)],
  ['a stop', $ => $.tool.call({ tool: 'TaskStop', task_id: 'bjob0001' } as never)],
]
for (const [path, end] of ENDS)
  test(`a job ended by ${path} before any poll read its output still shows the result it printed`, async ($, on) => {
    const w = await boot($, on)
    // The script prints its result and exits before the next poll; its last line has no newline.
    w.file.text = 'PROGRESS: compiling\nDONE: built'
    await end($)
    const endedAt = w.jobs.value.find(j => j.id === 'bjob0001')?.endedAt
    expect(endedAt).toBeTruthy()
    await w.clock.advance(5_000)
    await w.clock.settle()
    await w.clock.advance(5_000)
    await w.clock.settle()
    expect(w.row()?.last).toBe('built')
    expect(w.row()?.outcome).toBe('hit')
    expect(w.row()?.endedAt).toBe(endedAt)
  })


// The pane's clock moves only for a time it shows: a running watch's age, or a CI time GitHub still reads.
// Every stage is done, so no stage timer runs and its 1 s clock stays out of the counts.
const QUIET = { project: 'P', stage: 'done', phase: 2, phases: ['Build', 'Ship'] }
test('a background job that is no watch never redraws the pane', async ($, on) => {
  const work = await boot($, on)
  await send($, QUIET)
  await work.clock.settle()
  const before = work.ticks.n
  await work.clock.advance(30_000)
  await work.clock.settle()
  expect(work.ticks.n).toBe(before)
})
test('a running watch moves the pane clock on the 5 s read', async ($, on) => {
  const w = await boot($, on, {}, 'until gh pr checks 1; do sleep 30; done')
  await send($, QUIET)
  await w.clock.settle()
  const before = w.ticks.n
  await w.clock.advance(30_000)
  await w.clock.settle()
  expect(w.ticks.n).toBeGreaterThan(before)
})
const CI_LIVE = (prsUnread: boolean) => ({
  helpers: [],
  prsUnread,
  prsReadAt: 900_000,
  prRecords: { 'o/r#1': { ref: 'o/r#1', number: 1, title: 'T', url: 'https://github.com/o/r/pull/1', state: 'open', ci: 'running', ciStart: 900_000, branch: 'b', mergedAt: null, at: 900_000 } },
})
test('a CI record GitHub no longer reads does not tick the 1 s clock', async ($, on) => {
  const stale = await boot($, on, {}, 'make build', CI_LIVE(true))
  await send($, QUIET)
  await stale.clock.settle()
  const before = stale.ticks.n
  await stale.clock.advance(10_000)
  await stale.clock.settle()
  expect(stale.ticks.n).toBe(before)
})
test('a CI record GitHub reads ticks the 1 s clock', async ($, on) => {
  const read = await boot($, on, {}, 'make build', CI_LIVE(false))
  await send($, QUIET)
  await read.clock.settle()
  const before = read.ticks.n
  await read.clock.advance(10_000)
  await read.clock.settle()
  expect(read.ticks.n).toBeGreaterThanOrEqual(before + 5)
})


test('a job\'s PANEL: line and an update entry with the same id change one panel; a bad line leaves it, and the job is no watch', async ($, on) => {
  const w = await boot($, on)
  const { panels } = w
  const read = async () => {
    await w.clock.advance(5_000)
    await w.clock.settle()
  }
  await send($, { project: 'P', phases: ['Build', 'Ship'], phase: 0, panels: [{ id: 'files', kind: 'counter', title: 'Files', value: 1, of: 9 }] })
  w.file.text = 'PANEL: {"id":"files","value":4}\n'
  await read()
  expect(panels.value).toEqual([{ id: 'files', kind: 'counter', title: 'Files', stage: null, better: null, value: 4, of: 9, prev: 1 }])
  const good = panels.value
  // Not JSON, an unknown kind, a value that is no number, an entry over the size cap, and a new panel with no kind.
  const bad = ['{"id":"files",', '{"id":"files","kind":"chart"}', '{"id":"files","value":"six"}', `{"id":"files","title":"${'x'.repeat(5000)}"}`, '{"id":"other"}', '7']
  w.file.text += bad.map(x => `PANEL: ${x}\n`).join('')
  await read()
  expect(panels.value).toEqual(good)
  // The list is full at 12: a script's thirteenth panel is skipped, and the agent's is refused with the reason.
  w.file.text += Array.from({ length: 13 }, (_, k) => `PANEL: {"id":"p${k}","kind":"counter","value":${k}}\n`).join('')
  await read()
  expect(panels.value.length).toBe(12)
  const refused = JSON.stringify(await send($, { goalLine: 'New', panels: [{ id: 'late', kind: 'counter', value: 1 }] }))
  expect(refused).toMatch(/wrote nothing.*at most 12 panels/)
  w.file.text += `PANEL: {"id":"p0","remove":true}\n[12:00] PANEL: {"id":"files","value":6}\n`
  await read()
  expect(panels.value.length).toBe(11)
  expect([panels.value[0].value, panels.value[0].prev]).toEqual([6, 4])
  // The same file is not read twice, and the job, whatever its command, is no watch.
  await read()
  expect(panels.value[0].prev).toBe(4)
  expect(w.row()).toBeUndefined()
  const loop = (extra: object) => watchRows({ jobs: [{ id: 'l', kind: 'shell', description: 'Feed', command: 'while true; do measure; sleep 5; done', at: 1, ...extra }], helpers: [], agent: [], items: [], wakeups: [], at: 2 }).length
  expect([loop({}), loop({ feeds: true }), loop({ feeds: true, hits: 1 })]).toEqual([1, 0, 1])
  // An entry of each kind with bad fields is refused.
  const bads: [Record<string, unknown>, RegExp][] = [
    [{}, /needs id/],
    [{ id: 'x', kind: 'counter', title: 4 }, /title must be/],
    [{ id: 'x', kind: 'counter', better: 'up' }, /better must be/],
    [{ id: 'x', kind: 'progress', parts: [] }, /parts must be/],
    [{ id: 'x', kind: 'progress', parts: [{ name: 'A', n: 1, m: 0 }] }, /m above 0/],
    [{ id: 'x', kind: 'table', columns: [], rows: [] }, /columns must be/],
    [{ id: 'x', kind: 'table', columns: ['A', 'a'], rows: [{ name: 'r', values: [1] }] }, /its own name/],
    [{ id: 'x', kind: 'table', columns: ['A'], rows: [] }, /rows must be/],
    [{ id: 'x', kind: 'table', columns: ['A'], rows: [{ name: 'r', values: [1, 2] }] }, /each row needs/],
    [{ id: 'x', kind: 'table', columns: ['A'], rows: [{ name: 'r', values: [1] }], derived: { name: 'D', op: 'sum', from: 'A', to: 'A' } }, /derived needs/],
    [{ id: 'x', kind: 'board', things: [] }, /things must be/],
    [{ id: 'x', kind: 'board', things: [{ name: 'A', state: 'odd' }] }, /each state/],
  ]
  for (const [entry, re] of bads) expect(JSON.stringify(await send($, { panels: [entry] }))).toMatch(re)
  expect(JSON.stringify(await send($, { panels: {} }))).toMatch(/panels must be a list/)
  expect(panels.value.length).toBe(11)
})

test('a panel that names a stage holds it open until every value is measured, and the panels come back from the saved pane', async ($, on) => {
  const slot = 'pane-test-session-0009'
  const table = (id: string, stage: string | null) => ({ id, kind: 'table', title: id, stage, better: null, columns: ['Before', 'After'], rows: [{ name: 'A', values: [1, null] }], derived: null })
  const saved = {
    summary: { project: 'Saved', phases: ['Measure', 'Ship', 'Learn'], phase: 2, items: [], counts: [] },
    tasks: [],
    panels: [table('held', 'measure'), table('free', null), table('lost', 'No such stage')],
  }
  on('session.info', () => ({ value: { transcriptPath: '/x/test-session-0009.jsonl' } }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  const { store } = await boot($, on, { [slot]: saved })
  const alts = async (ui: any) => (await ui.findAll({ type: 'Svg' })).map((x: any) => String(x.props?.alt ?? ''))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // The panels came back with the pane. Both passed stages have no work left: only the one a panel gates is held.
  expect((await ui.findAll({ type: 'Button' })).some((x: any) => /Dashboard/.test(String(x.props?.label ?? '')))).toBe(true)
  let seen = await alts(ui)
  expect(seen).toContain('Measure: open')
  expect(seen).toContain('Ship: skipped')
  expect(seen.filter((a: string) => /^Gate/.test(a))).toEqual(['Gate: held measured'])
  await ui.unmount()
  // Every value measured: the gate is met and the stage is done. The change is saved.
  await send($, { panels: [{ id: 'held', rows: [{ name: 'A', values: [1, 2] }] }] })
  const after = await $.ui.mount({ ...PANE, surface: 'desktop' })
  seen = await alts(after)
  expect(seen).toContain('Measure: done')
  await after.unmount()
  const kept = store.get(slot) as any
  expect(kept.panels[0].rows[0].values).toEqual([1, 2])
  expect(kept.panels.length).toBe(3)
})

test('the Dashboard tab shows each kind of panel with what the pane works out, and is gone with no panel', async ($, on) => {
  await boot($, on)
  await send($, { project: 'P', phases: ['Build', 'Ship'], phase: 0 })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const tab = async () => (await ui.findAll({ type: 'Button' })).some((x: any) => /Dashboard/.test(String(x.props?.label ?? '')))
  expect(await tab()).toBe(false)
  await send($, {
    panels: [
      { id: 'count', kind: 'counter', title: 'Contacts', better: 'higher', value: 200, of: 1386 },
      { id: 'move', kind: 'progress', title: 'Migration', parts: [{ name: 'Shard 1', n: 50, m: 50 }, { name: 'Shard 2', n: 9, m: 30 }, { name: 'Shard 3', m: 20 }] },
      { id: 'cpu', kind: 'table', title: 'CPU', better: 'higher', columns: ['Before', 'After'], rows: [{ name: 'Indexer', values: [40, 15.5] }, { name: 'Sync', values: [10, 12] }], derived: { name: 'Saved', op: 'difference', from: 'After', to: 'Before' } },
      { id: 'cost', kind: 'table', title: 'Cost', better: 'lower', columns: ['Old', 'New'], rows: [{ name: 'Night', values: [80, 60] }, { name: 'Zero', values: [0, 5] }, { name: 'Day', values: [20, null] }], derived: { name: 'Change', op: 'percent', from: 'Old', to: 'New' } },
      { id: 'up', kind: 'board', title: 'Services', things: [{ name: 'Web', state: 'up' }, { name: 'Queue', state: 'degraded' }, { name: 'Mail', state: 'down' }, { name: 'Search' }] },
    ],
  })
  await send($, { panels: [{ id: 'count', value: 257 }] })
  expect(await tab()).toBe(true)
  await ui.press({ key: 'tab-dashboard' })
  const texts = async () => (await ui.findAll({ type: 'Text' })).map((x: any) => ({ text: String(x.text ?? ''), color: x.props?.color }))
  const all = await texts()
  const has = (text: string, color?: string) => expect(all.filter((x: any) => x.text === text && (color === undefined || x.color === color)).length).toBeGreaterThan(0)
  // Counter.
  has('257 of 1,386')
  has('+57 from 200, better', 'success')
  has('Measured 1 of 1')
  // Progress bar: each part, the total over the measured parts, and the bars.
  has('9 of 30 · 30%')
  has('– of 20')
  has('59 of 100 · 59%')
  has('Measured 2 of 3')
  const alts = (await ui.findAll({ type: 'Svg' })).map((x: any) => String(x.props?.alt ?? ''))
  expect(alts).toContain('Shard 2: 30%')
  expect(alts).toContain('Total: 59%')
  // Table: the derived column, its colors and the totals.
  has('Saved')
  has('+24.5 ✓', 'success')
  has('-2 ✕', 'error')
  has('27.5')
  has('+22.5 ✓', 'success')
  has('Measured 4 of 4')
  // Percent: lower is better here; a zero base or a missing value gives no figure, and so no derived total.
  has('-25% ✓', 'success')
  has('Measured 5 of 6')
  has('65')
  expect(all.filter((x: any) => /%/.test(x.text) && / [✓✕]$/.test(x.text)).length).toBe(1)
  // Status board.
  has('Up', 'success')
  has('Degraded', 'warning')
  has('Down', 'error')
  has('Not measured')
  has('1 up · 1 degraded · 1 down')
  has('Measured 3 of 4')
  // The last panel goes, and the tab with it: Progress shows again.
  await send($, { panels: ['count', 'move', 'cpu', 'cost', 'up'].map(id => ({ id, remove: true })) })
  expect(await tab()).toBe(false)
  expect((await texts()).some((x: any) => x.text === 'Build')).toBe(true)
  await ui.unmount()
})

test('a table sent with total false shows no Total row on the Dashboard tab, and a bad total is refused', async ($, on) => {
  await boot($, on)
  await send($, { project: 'P', phases: ['Build', 'Ship'], phase: 0 })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = async () => (await ui.findAll({ type: 'Text' })).map((x: any) => String(x.text ?? ''))
  await send($, { panels: [{ id: 'med', kind: 'table', title: 'Median', total: false, columns: ['Before'], rows: [{ name: 'A', values: [1] }, { name: 'B', values: [2] }] }] })
  await ui.press({ key: 'tab-dashboard' })
  expect((await texts()).includes('B')).toBe(true)
  expect((await texts()).includes('Total')).toBe(false)
  await send($, { panels: [{ id: 'med', total: true }] })
  expect((await texts()).includes('Total')).toBe(true)
  expect(JSON.stringify(await send($, { panels: [{ id: 'bad', kind: 'table', columns: ['A'], rows: [{ name: 'r', values: [1] }], total: 'no' }] }))).toMatch(/total must be/)
  await ui.unmount()
})

test('a watch line after a line longer than one 256 KiB read reaches the pane', async ($, on) => {
  const w = await boot($, on)
  w.file.text = `${'x'.repeat(256 * 1024 + 10)}\nHIT: next\n`
  for (let k = 0; k < 3; k++) {
    await w.clock.advance(5_000)
    await w.clock.settle()
  }
  expect(w.row()?.hits).toBe(1)
  expect(w.row()?.last).toBe('next')
})

test('a table total naming a column that does not exist is refused', async ($, on) => {
  await boot($, on)
  expect(JSON.stringify(await send($, { panels: [{ id: 'bad', kind: 'table', columns: ['A'], rows: [{ name: 'r', values: [1] }], total: ['Nope'] }] }))).toMatch(/not one of the columns/)
})
