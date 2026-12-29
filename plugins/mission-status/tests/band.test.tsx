import { expect, mock, test } from 'claude-code/testing'
import { ACT_KEEP_MS, ACTOR_S, GOALS_TOOL, ageText, rowWidgetLines, rowWidgetPlan, planHeight, widgetHeight, ROW_MAX_LINES, freshText, goalLineOf, liveAct, liveGoals, spanText, verbOf, withAct } from '../hooks/band'
import { checkGoals, goalEta, mergeGoals } from '../hooks/model'
import { mergePanels } from '../hooks/panels'
import type { Goal } from '../types'
import { pane } from './fixtures'

// The goal row above the chat box: its counts, its ETA from the pace of closes, and its live line.

const MIN = 60_000

test('goal-row-eta-from-the-pace-of-closes', () => {
  const t0 = 1_000_000
  let goals = mergeGoals([], [{ name: 'Row Shipped', left: 6, of: 6 }], t0)
  expect(goalEta(goals[0] as Goal, t0)).toBe(null)
  expect(goalLineOf(goals[0] as Goal, t0).eta).toBe('–')
  // Two items close in 10 minutes: four are left at the same pace, 20 minutes more.
  goals = mergeGoals(goals, [{ name: 'Row Shipped', left: 4, of: 6 }], t0 + 10 * MIN)
  const g = goals[0] as Goal
  expect(g.closed).toBe(2)
  expect(goalEta(g, t0 + 10 * MIN)).toBe(t0 + 30 * MIN)
  // Ten more minutes with no close: the pace halves, so the ETA moves later, never into the past.
  expect(goalEta(g, t0 + 20 * MIN)).toBe(t0 + 60 * MIN)
  expect(goalLineOf(g, t0 + 10 * MIN).count).toBe('4 of 6')
  expect(goalLineOf(g, t0 + 10 * MIN).state).toBe('open')
})

test('goal-row-a-larger-total-is-not-a-close', () => {
  const t0 = 1_000_000
  let goals = mergeGoals([], [{ name: 'Tests Pass', left: 3, of: 5 }], t0)
  // Two items added and one closed: the total grows by 2, left grows by 1, so one item closed.
  goals = mergeGoals(goals, [{ name: 'Tests Pass', left: 4, of: 7 }], t0 + MIN)
  expect((goals[0] as Goal).closed).toBe(1)
})

test('goal-row-eta-never-in-the-past-and-done-is-said', () => {
  const g: Goal = { name: 'A', left: 2, of: 4, firstAt: 0, closed: 2, lastCloseAt: 10 * MIN }
  expect((goalEta(g, 60 * MIN) as number) > 60 * MIN).toBe(true)
  const done = mergeGoals([], [{ name: 'A', left: 0, of: 4 }], 0)[0] as Goal
  expect(goalLineOf(done, 0).count).toBe('Done')
})

test('goal-row-refuses-a-bad-goal', () => {
  expect(checkGoals([{ name: 'A', left: 1 }])).toEqual([])
  expect(checkGoals('A')).toEqual(['goals must be a list'])
  expect(checkGoals([{ left: 1 }])).toEqual(['goals[0] needs name'])
  expect(checkGoals([{ name: 'A', left: -1 }])).toEqual(['goals[0].left must be a number from 0'])
})

test('goal-row-live-line-sits-under-the-active-goal', () => {
  const goals = mergeGoals([], [{ name: 'A', left: 0, of: 1 }, { name: 'B', left: 2, of: 3 }, { name: 'C', left: 1, of: 1, active: true }], 0)
  expect([...liveGoals(goals)]).toEqual(['C'])
  const unmarked = mergeGoals([], [{ name: 'A', left: 0, of: 1 }, { name: 'B', left: 2, of: 3 }], 0)
  expect([...liveGoals(unmarked)]).toEqual(['B'])
})

test('goal-row-action-line-takes-turns-and-counts-each-second', () => {
  let acts = withAct([], { who: null, text: 'Thinking', at: 0 })
  acts = withAct(acts, { who: 'Review the diff', text: 'Reading', at: 1000 })
  // The same word keeps its start, so the timer counts the whole stretch; a new word starts it again.
  acts = withAct(acts, { who: null, text: 'Thinking', at: 2000 })
  expect(acts.find(a => a.who === null)?.since).toBe(0)
  acts = withAct(acts, { who: null, text: 'Coding', at: 2000 })
  expect(acts.length).toBe(2)
  expect(liveAct(acts, 2000)).toEqual({ word: 'Coding', time: '0s' })
  expect(liveAct(acts, 2000 + ACTOR_S * 1000)).toEqual({ word: 'Review the diff: Reading', time: '4s' })
  expect(liveAct(acts, 2000 + 2 * ACTOR_S * 1000)).toEqual({ word: 'Coding', time: '6s' })
  // An actor with no action for the keep time leaves the line.
  expect(liveAct(acts, 2000 + ACT_KEEP_MS)).toBe(null)
  expect(spanText(72_000)).toBe('1m 12s')
})

test('goal-row-action-line-says-the-kind-of-work-not-the-command', () => {
  expect(verbOf('Bash', { command: 'kill 97975 97766' })).toBe('Running')
  expect(verbOf('Bash', { command: 'node --test worker/tests/a.test.mjs' })).toBe('Testing')
  expect(verbOf('Bash', { command: 'npx tsc -p .' })).toBe('Building')
  expect(verbOf('Bash', { command: 'git push origin x' })).toBe('Shipping')
  expect(verbOf('Edit', { file_path: '/a/b/band.tsx' })).toBe('Coding')
  expect(verbOf('Grep', { pattern: 'x' })).toBe('Reading')
  expect(verbOf('Agent', { description: 'Review the diff' })).toBe('Delegating')
  expect(verbOf('AskUserQuestion', {})).toBe('Waiting for you')
  expect(verbOf('ToolSearch', {})).toBe(null)
  expect(verbOf('mcp__mission-status__goals', {})).toBe(null)
})

test('goal-row-says-how-fresh-the-counts-are', () => {
  expect(ageText(12_000)).toBe('12s ago')
  expect(ageText(3 * MIN + 5000)).toBe('3m ago')
  expect(ageText(65 * MIN)).toBe('1h 5m ago')
  expect(freshText(true, '')).toBe('Live')
  expect(freshText(true, '12s ago')).toBe('Live · updated 12s ago')
  expect(freshText(false, '3m ago')).toBe('Updated 3m ago · waits for the next turn')
})

test('goal-row-keeps-a-goal-description', () => {
  const g = mergeGoals([], [{ name: 'A', about: 'The row shows the counts', left: 1, of: 2 }], 0)[0] as Goal
  expect(goalLineOf(g, 0).about).toBe('The row shows the counts')
  expect(checkGoals([{ name: 'A', left: 1, about: 3 }])).toEqual(['goals[0].about must be text'])
})

test('goal-row-tool-takes-panels-with-no-pane-started', async ($, on) => {
  const panels = { value: [] as any[] }
  const goals = { value: [] as any[] }
  on('state.set', (_: unknown, e: { plugin: string; key: string; value: unknown }, next: any) => {
    const v = e.value as any
    const plain = v !== null && typeof v === 'object' && !Array.isArray(v) && 'value' in v ? v.value : v
    if (e.plugin === 'mission-status' && e.key === 'panels') panels.value = plain
    if (e.plugin === 'mission-status' && e.key === 'goals') goals.value = plain
    return next(e)
  })
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'mission-status' } }))
  on('agent.list', () => ({ value: [] }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const call = (args: Record<string, unknown>) => $.tool.call({ tool: GOALS_TOOL, ...args } as never)
  // Panels alone: the same merge and the same stored list as the pane's update, with no pane started.
  await call({ panels: [{ id: 'files', kind: 'counter', title: 'Files', value: 1, of: 9 }] })
  expect(panels.value).toEqual([{ id: 'files', kind: 'counter', title: 'Files', stage: null, better: null, value: 1, of: 9, prev: null }])
  await call({ goals: [{ name: 'Files Moved', left: 5, of: 9 }], panels: [{ id: 'files', value: 4 }] })
  expect([panels.value[0].value, panels.value[0].prev]).toEqual([4, 1])
  expect(goals.value.map((g: Goal) => g.name)).toEqual(['Files Moved'])
  // A bad panel refuses the whole call: the goals and the panels stay as they were.
  const refused = JSON.stringify(await call({ goals: [], panels: [{ id: 'bad', kind: 'gauge' }] }))
  expect(refused).toMatch(/wrote nothing.*kind must be one of/)
  expect(goals.value.length).toBe(1)
  expect(panels.value.length).toBe(1)
  // The panel caps hold: the thirteenth panel is refused.
  await call({ panels: Array.from({ length: 11 }, (_, k) => ({ id: `c${k}`, kind: 'counter', value: k })) })
  expect(panels.value.length).toBe(12)
  expect(JSON.stringify(await call({ panels: [{ id: 'late', kind: 'counter', value: 1 }] }))).toMatch(/at most 12 panels/)
  expect(JSON.stringify(await call({}))).toMatch(/send goals, panels or both/)
})

test('goal-row-draws-counter-progress-and-board-widgets-with-the-dashboard-figures', async ($, on) => {
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'mission-status' } }))
  on('agent.list', () => ({ value: [] }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const call = (args: Record<string, unknown>) => $.tool.call({ tool: GOALS_TOOL, ...args } as never)
  await call({
    goals: [{ name: 'Files Moved', left: 5, of: 9 }],
    panels: [
      { id: 'files', kind: 'counter', title: 'Files Left', value: 9, better: 'lower' },
      { id: 'build', kind: 'progress', title: 'Build', parts: [{ name: 'Pages', n: 3, m: 4 }, { name: 'Images', n: 1, m: 4 }] },
      { id: 'hosts', kind: 'board', title: 'Hosts', things: [{ name: 'Web', state: 'up' }, { name: 'Queue', state: 'down' }] },
    ],
  })
  await call({ panels: [{ id: 'files', value: 4 }] })
  const ui = await $.ui.mount({ plugin: 'mission-status', component: 'AbovePrompt', requestId: 'row', surface: 'desktop', props: { hasSurvey: false, isWorking: false, bodyColumns: 80 } } as never)
  const texts = ((await ui.findAll({ type: 'Text' })) as { text?: string }[]).map(x => x.text ?? '')
  // Under the goals: each widget's title and the Dashboard's own figures.
  for (const want of ['Files Moved', 'Files Left', '4', '-5 from 9, better', 'Build', 'Pages', '3 of 4 · 75%', 'Images', '1 of 4 · 25%', 'Total', '4 of 8 · 50%', 'Hosts', 'Web', 'Up', 'Queue', 'Down', '1 up · 1 down'])
    expect(texts.includes(want)).toBe(true)
  // The meters and icons carry what they show.
  const alts = ((await ui.findAll({ type: 'Svg' })) as { props?: { alt?: string } }[]).map(x => x.props?.alt ?? '')
  expect(alts.includes('Pages: 3 of 4 · 75%')).toBe(true)
  expect(alts.includes('Down')).toBe(true)
})

test('goal-row-pairs-small-widgets-two-to-a-line', () => {
  const { panels } = mergePanels([], [
    { id: 'a', kind: 'counter', value: 1 },
    { id: 'b', kind: 'board', things: [{ name: 'Web', state: 'up' }] },
    { id: 'c', kind: 'counter', value: 2 },
    { id: 'd', kind: 'progress', parts: [{ name: 'P', n: 1, m: 2 }] },
    { id: 'e', kind: 'counter', value: 3 },
    { id: 'f', kind: 'table', columns: ['X'], rows: [{ name: 'R', values: [1] }] },
    { id: 'g', kind: 'counter', value: 4 },
  ])
  expect(rowWidgetLines(panels).map(l => l.map(p => p.id).join(''))).toEqual(['ab', 'c', 'd', 'e', 'f', 'g'])
})

test('goal-row-draws-a-table-full-width-with-its-derived-column', async ($, on) => {
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'mission-status' } }))
  on('agent.list', () => ({ value: [] }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({
    tool: GOALS_TOOL,
    goals: [{ name: 'Gates', left: 2, of: 4 }],
    panels: [
      {
        id: 'gate',
        kind: 'table',
        title: 'Gate Minutes',
        columns: ['Before', 'After', 'Runs', 'Fails'],
        derived: { name: 'Median saved', from: 'Before', to: 'After', op: 'difference' },
        better: 'lower',
        rows: [{ name: 'Unit', values: [10, 6, 20, 1] }, { name: 'Lint', values: [4, 3, 20, 0] }],
      },
    ],
  } as never)
  const ui = await $.ui.mount({ plugin: 'mission-status', component: 'AbovePrompt', requestId: 'row', surface: 'desktop', props: { hasSurvey: false, isWorking: false, bodyColumns: 80 } } as never)
  const texts = ((await ui.findAll({ type: 'Text' })) as { text?: string }[]).map(x => x.text ?? '')
  for (const want of ['Gate Minutes', 'Before', 'After', 'Runs', 'Fails', 'Median saved', 'Unit', '-4 ✓', 'Lint', '-1 ✓', 'Total', '-5 ✓', '14'])
    expect(texts.includes(want)).toBe(true)
})

// The row and the Dashboard tab read one stored list of widgets, so a widget sent through either tool shows in both.
const both = async ($: any, on: any) => {
  const store = new Map<string, unknown>()
  on('store.get', (_: unknown, e: { key: string }) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => (store.set(e.key, JSON.parse(JSON.stringify(e.value))), { value: undefined }))
  on('store.delete', (_: unknown, e: { key: string }) => (store.delete(e.key), { value: undefined }))
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('session.info', () => ({ value: { transcriptPath: '/x/projects/p/same-both-0001.jsonl' } }))
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'mission-status' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('classic.Stop', () => ({}))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'mission-status', args: '' } as never)
  const textsOf = async (ui: any) => ((await ui.findAll({ type: 'Text' })) as { text?: string }[]).map(x => String(x.text ?? ''))
  return {
    store,
    goals: (args: Record<string, unknown>) => $.tool.call({ tool: GOALS_TOOL, ...args } as never),
    update: (args: Record<string, unknown>) => $.tool.call({ tool: 'mcp__mission-status__update', ...args } as never),
    // What each surface shows now: the row's texts, then the Dashboard tab's.
    seen: async () => {
      const row = await $.ui.mount({ plugin: 'mission-status', component: 'AbovePrompt', requestId: 'row', surface: 'desktop', props: { hasSurvey: false, isWorking: false, bodyColumns: 80 } } as never)
      const dash = await $.ui.mount({ ...pane(60, 60), surface: 'desktop' })
      await dash.press({ key: 'tab-dashboard' }).catch(() => undefined)
      const out = { row: await textsOf(row), dashboard: await textsOf(dash) }
      await row.unmount()
      await dash.unmount()
      return out
    },
  }
}

test('same-in-both: a widget sent through either tool shows in the row and the Dashboard tab, and a removal removes it in both', async ($, on) => {
  const t = await both($, on)
  await t.update({ project: 'P', phases: ['Plan', 'Build'], phase: 1 })
  await t.goals({ goals: [{ name: 'Files Moved', left: 5, of: 9 }] })
  // Sent through the goals tool, then through the update tool.
  await t.goals({ panels: [{ id: 'files', kind: 'counter', title: 'Files Left', value: 9, better: 'lower' }] })
  await t.update({ panels: [{ id: 'hosts', kind: 'board', title: 'Hosts', things: [{ name: 'Web', state: 'up' }, { name: 'Queue', state: 'down' }] }] })
  let s = await t.seen()
  for (const want of ['Files Left', 'Hosts', 'Web', 'Queue', '1 up · 1 down']) expect([want, s.row.includes(want), s.dashboard.includes(want)]).toEqual([want, true, true])
  // Changed through the other tool from the one that sent it.
  await t.update({ panels: [{ id: 'files', value: 4 }] })
  await t.goals({ panels: [{ id: 'hosts', things: [{ name: 'Web', state: 'up' }, { name: 'Queue', state: 'up' }] }] })
  s = await t.seen()
  for (const want of ['-5 from 9, better', '2 up']) expect([want, s.row.includes(want), s.dashboard.includes(want)]).toEqual([want, true, true])
  // Removed through either tool: gone from both.
  await t.goals({ panels: [{ id: 'files', remove: true }] })
  await t.update({ panels: [{ id: 'hosts', remove: true }] })
  s = await t.seen()
  for (const gone of ['Files Left', 'Hosts', 'Web']) expect([gone, s.row.includes(gone), s.dashboard.includes(gone)]).toEqual([gone, false, false])
})

test('same-in-both: a widget sent last through the goals tool is saved, so a restart keeps it', async ($, on) => {
  const t = await both($, on)
  await t.update({ project: 'P', phases: ['Plan', 'Build'], phase: 1 })
  await t.goals({ goals: [{ name: 'Files Moved', left: 5, of: 9 }] })
  await t.goals({ panels: [{ id: 'files', kind: 'counter', title: 'Files Left', value: 9 }] })
  const saved = (t.store.get('pane-same-both-0001') as { panels?: { id: string }[] } | undefined)?.panels?.map(p => p.id)
  expect(saved).toEqual(['files'])
})

const TABLE = {
  id: 'gate',
  kind: 'table',
  title: 'Gate Minutes',
  columns: ['Before', 'After', 'Runs', 'Fails'],
  derived: { name: 'Median saved', from: 'Before', to: 'After', op: 'difference' },
  better: 'lower',
  rows: [{ name: 'Unit tests of the whole long named suite', values: [10, 6, 20, 1] }, { name: 'Lint', values: [4, 3, 20, 0] }],
}

test('goal-row-narrow-keeps-every-figure-of-a-four-column-table', async ($, on) => {
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'mission-status' } }))
  on('agent.list', () => ({ value: [] }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: GOALS_TOOL, goals: [{ name: 'Gates', left: 2, of: 4 }], panels: [TABLE] } as never)
  const ui = await $.ui.mount({ plugin: 'mission-status', component: 'AbovePrompt', requestId: 'row', surface: 'desktop', props: { hasSurvey: false, isWorking: false, bodyColumns: 40 } } as never)
  const texts = ((await ui.findAll({ type: 'Text' })) as { text?: string }[]).map(x => x.text ?? '')
  // One short block per row: its name, then every column with its name beside the figure.
  for (const want of ['Gate Minutes', 'Before 10 · After 6 · Runs 20 · Fails 1 · Median saved -4 ✓', 'Before 4 · After 3 · Runs 20 · Fails 0 · Median saved -1 ✓', 'Total', 'Before 14 · After 9 · Runs 40 · Fails 1 · Median saved -5 ✓'])
    expect(texts.includes(want)).toBe(true)
})

const MIXED = (): Record<string, unknown>[] => [
  ...[0, 1, 2].map(k => ({ ...TABLE, id: `t${k}`, title: `Table ${k}` })),
  ...[0, 1, 2].map(k => ({ id: `p${k}`, kind: 'progress', title: `Progress ${k}`, parts: [{ name: 'A', n: 1, m: 2 }, { name: 'B', n: 2, m: 4 }] })),
  ...[0, 1, 2].map(k => ({ id: `c${k}`, kind: 'counter', title: `Counter ${k}`, value: 4, of: 9 })),
  ...[0, 1, 2].map(k => ({ id: `b${k}`, kind: 'board', title: `Board ${k}`, things: [{ name: 'api', state: 'up' }, { name: 'db', state: 'down' }] })),
]

for (const columns of [80, 40]) {
  test(`goal-row-twelve-mixed-widgets-all-show-a-title-within-the-cap-at-${columns}-columns`, async ($, on) => {
    const { panels } = mergePanels([], MIXED() as never)
    expect(panels.length).toBe(12)
    const plan = rowWidgetPlan(panels, columns)
    expect(planHeight(plan) <= ROW_MAX_LINES).toBe(true)
    on('tool.register', () => ({ value: {} }))
    on('command.register', () => ({ value: { command: 'mission-status' } }))
    on('agent.list', () => ({ value: [] }))
    on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
    mock.clock(on, { now: 1_000_000 })
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await $.tool.call({ tool: GOALS_TOOL, goals: [{ name: 'Gates', left: 2, of: 4 }], panels } as never)
    const ui = await $.ui.mount({ plugin: 'mission-status', component: 'AbovePrompt', requestId: 'row', surface: 'desktop', props: { hasSurvey: false, isWorking: false, bodyColumns: columns } } as never)
    const texts = ((await ui.findAll({ type: 'Text' })) as { text?: string }[]).map(x => x.text ?? '')
    for (const p of panels) expect(texts.includes(p.title as string)).toBe(true)
  })
}

test('goal-row-a-widget-collapses-to-one-line-before-any-is-hidden', () => {
  const { panels } = mergePanels([], Array.from({ length: 6 }, (_, k) => ({ ...TABLE, id: `t${k}` })))
  const plan = rowWidgetPlan(panels, 80)
  expect(plan.some(l => l.collapsed)).toBe(true)
  expect(plan.filter(l => l.collapsed).every(l => l.height === 1)).toBe(true)
})

test('goal-row-a-narrow-table-counts-the-rows-its-figure-line-wraps-to', () => {
  const { panels } = mergePanels([], [TABLE] as never)
  // Title, then per row a name line and a 58 character figure line that wraps to 2 rows at 38 cells, and the Total block.
  expect(widgetHeight(panels[0] as never, 40)).toBe(1 + 3 * 3)
})

test('goal-row-narrow-table-sent-with-total-false-shows-every-row-and-no-total', async ($, on) => {
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'mission-status' } }))
  on('agent.list', () => ({ value: [] }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: GOALS_TOOL, goals: [{ name: 'Gates', left: 2, of: 4 }], panels: [{ ...TABLE, total: false }] } as never)
  const ui = await $.ui.mount({ plugin: 'mission-status', component: 'AbovePrompt', requestId: 'row', surface: 'desktop', props: { hasSurvey: false, isWorking: false, bodyColumns: 40 } } as never)
  const texts = ((await ui.findAll({ type: 'Text' })) as { text?: string }[]).map(x => x.text ?? '')
  for (const want of ['Before 10 · After 6 · Runs 20 · Fails 1 · Median saved -4 ✓', 'Before 4 · After 3 · Runs 20 · Fails 0 · Median saved -1 ✓']) expect(texts.includes(want)).toBe(true)
  expect(texts.includes('Total')).toBe(false)
})

test('a table sent with total false shows no Total row in the goal row', async ($, on) => {
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'mission-status' } }))
  on('agent.list', () => ({ value: [] }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({
    tool: GOALS_TOOL,
    goals: [{ name: 'Gates', left: 2, of: 4 }],
    panels: [{ id: 'gate', kind: 'table', title: 'Gate Minutes', total: false, columns: ['Median'], rows: [{ name: 'Unit', values: [10] }, { name: 'Lint', values: [4] }] }],
  } as never)
  const ui = await $.ui.mount({ plugin: 'mission-status', component: 'AbovePrompt', requestId: 'row', surface: 'desktop', props: { hasSurvey: false, isWorking: false, bodyColumns: 80 } } as never)
  const texts = ((await ui.findAll({ type: 'Text' })) as { text?: string }[]).map(x => x.text ?? '')
  expect(texts.includes('Lint')).toBe(true)
  expect(texts.includes('Total')).toBe(false)
  expect(texts.includes('14')).toBe(false)
})

test('a table sent with a list of total columns sums only those in the goal row', async ($, on) => {
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'mission-status' } }))
  on('agent.list', () => ({ value: [] }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({
    tool: GOALS_TOOL,
    goals: [{ name: 'Gates', left: 2, of: 4 }],
    panels: [{ id: 'gate', kind: 'table', title: 'Gate Minutes', better: 'lower', total: ['Runs', 'Fails'], columns: ['Before', 'After', 'Runs', 'Fails'], derived: { name: 'Median saved', from: 'Before', to: 'After', op: 'difference' }, rows: [{ name: 'Unit', values: [10, 6, 20, 1] }, { name: 'Lint', values: [4, 3, 21, 0] }] }],
  } as never)
  const ui = await $.ui.mount({ plugin: 'mission-status', component: 'AbovePrompt', requestId: 'row', surface: 'desktop', props: { hasSurvey: false, isWorking: false, bodyColumns: 80 } } as never)
  const texts = ((await ui.findAll({ type: 'Text' })) as { text?: string }[]).map(x => x.text ?? '')
  expect(texts.includes('Total')).toBe(true)
  expect(texts.includes('41')).toBe(true)
  expect(texts.includes('-5 ✓')).toBe(false)
  expect(texts.includes('14')).toBe(false)
})
