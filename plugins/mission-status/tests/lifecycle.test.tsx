import { expect, mock, test } from 'claude-code/testing'
import { accountHash } from '../hooks/onboarding'
import { CONSENT_LINE, DEMO_MS, demoFrame, STILL_SVG, WELCOME_LINE } from '../hooks/onboarding-art'
import { CHECK_EVERY_MS, isNewer, RELEASES_URL, releaseVersion, RELOAD_LIMIT_MS } from '../hooks/update'
import { MANUAL_COMMAND, updateText } from '../hooks/update-line'
import { CONSENT_KEY } from '../hooks/metrics'
import { TEMPLATES_KEY } from '../hooks/model'

// Each block below was one test file. The blocks keep their own helpers and state; one file runs in one child.

// The person starts Mission status, by the command or by a typed message.
const startIt = ($: any) => $.command.run({ command: 'mission-status', args: '' } as never) as Promise<{ text?: string; context?: string[] }>
// The whole input the system prompt is composed from: with a field missing the engine skips the plugin's hook.
const COMPOSE = { model: 'm', promptModel: 'm', surfaces: ['desktop'], tools: [], outputStyle: null, traits: [] } as const

// ---- the start: nothing of Mission status before it
{
const PANE = {
  plugin: 'mission-status',
  component: 'Pane',
  requestId: 'progress',
  props: { title: 'Progress', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const
const UPDATE = 'mcp__mission-status__update'
const SLOT = 'pane-start-session-0001'
const STEPS = [
  { content: 'Read the plan', status: 'completed' },
  { content: 'Build the schema', status: 'in_progress' },
  { content: 'Write the tests', status: 'pending' },
]

// The harness refuses a second hook on one event and matcher in a test ('registered twice'): record calls inside boot.
// The hooks run in a separate module instance, so a setter exported by the plugin does not reach it: answer a state.get.
// The world beneath the plugin, traffic off, so the reminders and the turn hold would show.
const boot = async ($: any, on: any, o: { kept?: Record<string, unknown>; transcript?: string; headless?: boolean; placed?: boolean } = {}) => {
  const w = { opened: [] as string[], tools: [] as string[], commands: [] as string[], runs: [] as string[], prompts: [] as any[], modelCalls: 0 }
  const clock = mock.clock(on, { now: 1_000_000 })
  mock.env(on, { HOME: '/home/u', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' })
  mock.store(on, o.kept ?? {})
  on('tool.register', (_: unknown, e: { name: string }) => (w.tools.push(e.name), { value: {} }))
  on('command.register', (_: unknown, e: { name: string }) => (w.commands.push(e.name), { value: { command: e.name } }))
  on('ui.open', (_: unknown, e: { id: string }) => (w.opened.push(e.id), { value: { isPlaced: o.placed !== false } }))
  on('theme.set', () => ({ value: { isDrawn: true, requestId: 'b' } }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', (_: unknown, e: { argv: string[] }) => {
    w.runs.push(e.argv.slice(0, 2).join(' '))
    return { value: { exitCode: e.argv[0] === 'git' ? 0 : 1, stdout: 'feature/x\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.info', () => ({ value: { transcriptPath: '/x/projects/p/start-session-0001.jsonl' } }))
  const t = o.transcript ?? ''
  on('fs.stat', () => ({ value: { kind: 'file', size: t.length, mtimeMs: 0, isLink: false } }))
  on('fs.read', (_: unknown, e: { path: string; offset?: number; length?: number }) => (e.path.endsWith('.jsonl') ? { value: t.slice(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? t.length)) } : { deny: 'ENOENT' }))
  on('session.messages', () => ({ value: [] }))
  on('model.complete', () => (w.modelCalls++, { value: { isAnswered: false, reason: 'aborted' } }))
  on('tool.call', () => ({ result: 'ok' }))
  on('prompt.submit', (_: unknown, e: any) => (w.prompts.push(e), { text: e.text, context: e.context }))
  on('prompt.compose', () => ({ sections: [] }))
  on('classic.SessionStart', () => ({}))
  on('classic.Stop', () => ({}))
  on('turn.complete', () => ({ text: '' }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.attach', (_: unknown, e: { clientId: string }) => ({ clientId: e.clientId }))
  if (o.headless === true) await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  else await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  return { ...w, w, clock }
}
const plan = ($: any, items: unknown[] = STEPS) => $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items } as never)
const type = async ($: any, w: { prompts: any[] }, text: string, origin: unknown = { kind: 'composer' }) => {
  await $.prompt.submit({ text, origin, wait: false } as never)
  return (w.prompts.at(-1)?.context ?? []) as string[]
}
const ruleIds = async ($: any) => ((await $.prompt.compose(COMPOSE as never)) as { sections: { id: string }[] }).sections.map(x => x.id)
const stages = async ($: any) => {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const out = (await ui.findAll({ type: 'Svg' })).map((x: any) => String(x.props?.alt ?? ''))
  await ui.unmount()
  return out
}
// A session with a task list, many tool calls, a goal, a compaction, a second surface and a turn's end.
const busy = async ($: any, s: { w: any; clock: any }) => {
  const said: unknown[] = []
  said.push((await plan($)).context)
  for (let k = 0; k < 8; k++) said.push((await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' } as never)).context)
  said.push(...(await type($, s.w, '/goal ship it')))
  said.push(...(await type($, s.w, 'Do not say start mission status in a sentence')))
  said.push((await $.classic.SessionStart({ source: 'compact' } as never)).additionalContext)
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await s.clock.advance(11 * 60_000)
  said.push((await $.tool.call({ tool: 'Read', file_path: '/a' } as never)).context)
  said.push((await $.classic.Stop({ stop_hook_active: false } as never)).block)
  return said.filter(x => x !== undefined && JSON.stringify(x) !== '[]')
}

test('before the start: a task list, a goal, a compaction and many tool calls open no pane and no Welcome, and the session has only the goal row (its tool and its rule): no update tool, text, reminder or held turn', { timeoutMs: 30_000 }, async ($, on) => {
  const s = await boot($, on)
  expect(await busy($, s)).toEqual([])
  expect(await ruleIds($)).toEqual(['mission-status:goals'])
  expect(s.opened).toEqual([])
  expect(s.tools).toEqual(['goals'])
  expect(s.runs).toEqual([])
  expect(s.w.modelCalls).toBe(0)
  expect(s.commands).toContain('mission-status')
  expect((await $.tool.call({ tool: UPDATE, project: 'P', phase: 0 } as never)).deny).toMatch(/not started/)
  expect(s.opened).toEqual([])
})

// Each way to start, in the middle of that session: what the agent reads of it.
const WAYS: [string, ($: any, w: any) => Promise<string[]>][] = [
  ['/mission-status', async $ => (await startIt($)).context ?? []],
  ['a typed "start mission status"', ($, w) => type($, w, 'Please do this:\n  Start Mission-Status.\nThanks')],
]
for (const [way, begin] of WAYS)
  test(`${way} in the middle of a session opens the pane with the current task list, starts the reads and gives the agent the rule; a second start only opens it`, { timeoutMs: 30_000 }, async ($, on) => {
    const s = await boot($, on)
    await busy($, s)
    const told = (await begin($, s.w)).join('\n')
    expect(told).toContain('# Mission status pane')
    expect(told).toContain('the person started it')
    expect(s.opened.filter(x => x === 'progress')).toEqual(['progress'])
    expect(s.opened).toContain('mission-status-welcome')
    expect(s.tools).toEqual(['goals', 'update'])
    expect(await ruleIds($)).toEqual(['mission-status:goals', 'mission-status:progress'])
    const alts = await stages($)
    for (const x of STEPS) expect(alts.some((a: string) => a.startsWith(`${x.content}: `))).toBe(true)
    await s.clock.settle()
    expect(s.runs.some(x => x.startsWith('git '))).toBe(true)
    expect(s.runs).toContain('gh pr')
    // The turn the start came in is not held, and what came before the start counts for no reminder.
    expect((await $.tool.call({ tool: 'Read', file_path: '/a' } as never)).context ?? []).toEqual([])
    expect((await $.classic.Stop({ stop_hook_active: false } as never)).block).toBeUndefined()
    expect((await $.classic.SessionStart({ source: 'compact' } as never)).additionalContext?.length).toBe(1)
    expect(await begin($, s.w)).toEqual([])
    expect(s.opened.filter(x => x === 'progress').length).toBe(2)
  })

test('a typed start counts only as a line of its own, from the person', async ($, on) => {
  const s = await boot($, on)
  await type($, s.w, 'When I say "start mission status", do nothing')
  await type($, s.w, 'start mission status now')
  for (const kind of ['task-notification', 'scheduled-trigger', 'peer', 'observer']) await type($, s.w, 'start mission status', { kind })
  expect(s.opened).toEqual([])
  await type($, s.w, 'START MISSION STATUS!')
  expect(s.opened).toContain('progress')
})

test('a start the app does not show still counts, and the answer says so', async ($, on) => {
  const s = await boot($, on, { placed: false })
  expect((await startIt($)).text).toMatch(/did not open/)
  expect(s.tools).toEqual(['goals', 'update'])
  expect((await type($, s.w, 'start mission status')).join('')).toMatch(/did not open/)
})

test('a headless run stays without Mission status, whatever its prompt says', async ($, on) => {
  const s = await boot($, on, { headless: true, placed: false })
  expect(await type($, s.w, 'start mission status')).toEqual([])
  expect(s.opened).toEqual([])
  expect((await startIt($)).context).toBeUndefined()
  expect(s.tools).toEqual([])
  expect(await ruleIds($)).toEqual([])
})

test('/mission-status where no surface attached but the app shows the pane starts it: a person is there', async ($, on) => {
  const s = await boot($, on, { headless: true })
  expect((await startIt($)).text).toBe('The Mission status pane is open.')
  expect(s.opened.filter(x => x === 'progress')).toEqual(['progress'])
  expect(s.tools).toEqual(['goals', 'update'])
  expect(await ruleIds($)).toEqual(['mission-status:goals', 'mission-status:progress'])
})

test('a resumed session with a saved pane opens nothing until a start brings that pane back with the current task list', async ($, on) => {
  const item = { id: 'a', phase: 1, name: 'Write the code', status: 'next', after: null, parent: null, when: null }
  const saved = { summary: { project: 'Saved work', phases: ['Plan', 'Build'], phase: 1, stage: 'build', items: [item] }, tasks: [{ name: 'Read the plan', status: 'now', phase: 0 }] }
  const s = await boot($, on, { kept: { [SLOT]: saved } })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await plan($)
  await s.clock.advance(6_000)
  expect(s.opened).toEqual([])
  expect(s.runs).toEqual([])
  expect(await ruleIds($)).toEqual(['mission-status:goals'])
  await startIt($)
  expect(s.opened).toContain('progress')
  const alts = await stages($)
  expect(alts.some((a: string) => a.startsWith('Write the code: '))).toBe(true)
  // A step the saved pane does not know goes to its current stage.
  expect(alts.some((a: string) => a.startsWith('Build the schema: '))).toBe(true)
})

test('a start after an app restart reads the task list from the plan calls of the transcript', async ($, on) => {
  const call = (input: unknown, extra: object = {}) => JSON.stringify({ type: 'assistant', ...extra, message: { content: [{ type: 'tool_use', id: 't', name: 'mcp__ccd_turn__update_plan', input }] } })
  const transcript = [call({ items: STEPS }), '{"cut "tool_use" "mcp__ccd_turn__update_plan"', call({ items: [{ content: 'Helper step', status: 'pending' }] }, { isSidechain: true }), call({ advance: true }), ''].join('\n')
  await boot($, on, { transcript })
  await startIt($)
  const alts = await stages($)
  expect(alts.some((a: string) => a.startsWith('Build the schema: done'))).toBe(true)
  expect(alts.some((a: string) => a.startsWith('Write the tests: '))).toBe(true)
  expect(alts.some((a: string) => a.startsWith('Helper step'))).toBe(false)
})

test('a plugin reload keeps a started session running, with its update tool; an app start as an SDK host goes on at the attach', async ($, on) => {
  const s = await boot($, on)
  await plan($)
  await startIt($)
  const n = s.opened.filter(x => x === 'progress').length
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(s.tools).toEqual(['goals', 'update', 'goals', 'update'])
  expect(s.opened.filter(x => x === 'progress').length).toBe(n + 1)
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  expect(s.tools.slice(4)).toEqual(['update'])
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  expect(s.tools.slice(4)).toEqual(['update', 'goals'])
  await s.clock.settle()
  expect(s.opened.filter(x => x === 'progress').length).toBe(n + 2)
  expect(await ruleIds($)).toEqual(['mission-status:goals', 'mission-status:progress'])
  expect((await $.tool.call({ tool: UPDATE, project: 'P', phase: 0 } as never)).deny).toBeUndefined()
  // A goal in a started session sets the goal line.
  await type($, s.w, '/goal Ship the start')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Ship the start$/ })).toBeTruthy()
  await ui.unmount()
})
}

// ---- was onboarding.test.tsx
{
const WELCOME = {
  plugin: 'mission-status',
  component: 'Pane',
  requestId: 'mission-status-welcome',
  props: { title: 'Welcome', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const BACKDROP = (plugin: string, scene: string) =>
  ({ plugin: 'mission-status', component: 'Backdrop', requestId: 'backdrop', props: { scene, plugin, glass: false } }) as const

type Log = { opened: { id: string; title?: string }[]; closed: string[]; themes: unknown[]; clears: number; commands: string[]; writes: Record<string, unknown[]>; clocks: number[] }

// Stands for the engine beneath the plugin, and records what the onboarding asks of it.
const start = async ($: any, on: any, opts: { surface?: string | null; onboarded?: boolean; surfaces?: string[]; clock?: { at: number } } = {}) => {
  const log: Log = { opened: [], closed: [], themes: [], clears: 0, commands: [], writes: {}, clocks: [] }
  on('tool.register', () => ({ value: {} }))
  on('command.register', (_: unknown, e: { name: string }) => (log.commands.push(e.name), { value: { command: e.name } }))
  on('ui.open', (_: unknown, e: { id: string; title?: string }) => (log.opened.push(e), { value: { isPlaced: true } }))
  on('ui.close', (_: unknown, e: { id: string }) => (log.closed.push(e.id), { value: undefined }))
  on('theme.set', (_: unknown, e: unknown) => (log.themes.push(e), { value: { isDrawn: true, requestId: 'backdrop' } }))
  on('theme.clear', () => (log.clears++, { value: { isDrawn: false, reason: 'cleared' } }))
  // The surfaces the session draws on: the one it started on and any that attach later, as the app reports them.
  const attached: string[] = []
  const startSurface = opts.surface === undefined ? 'desktop' : opts.surface
  on('session.surfaces', () => ({ value: opts.surfaces ?? [...(startSurface === null ? [] : [startSurface]), ...attached] }))
  on('agent.list', () => ({ value: [] }))
  on('clock.every', (_: unknown, e: { ms: number }) => (log.clocks.push(e.ms), { value: {} }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.attach', (_: unknown, e: { clientId: string; surface: string }) => (attached.push(e.surface), { clientId: e.clientId }))
  // Each write passes through to the store; the test keeps a copy.
  on('state.set', { plugin: 'mission-status' }, (_: unknown, e: { key: string; value: unknown }, next: any) => {
    ;(log.writes[e.key] ??= []).push(e.value)
    return next(e)
  })
  // An earlier run that finished the onboarding.
  // The pane clock, set by the test to move the demo.
  if (opts.clock) on('state.get', { plugin: 'mission-status', key: 'now' }, () => ({ value: { value: opts.clock!.at, version: 1 } }))
  if (opts.onboarded) on('state.get', { plugin: 'mission-status', key: 'onboarded' }, () => ({ value: { value: true, version: 1 } }))
  await $.session.start({ cwd: '/', surface: opts.surface === undefined ? 'desktop' : opts.surface, isInteractive: true })
  if (opts.surface !== null) await startIt($)
  return log
}
const last = (log: Log, key: string) => log.writes[key]?.at(-1)
// `find` takes no `alt`: read every Svg and match its alt text here.
const svgAlt = async (ui: any, alt: RegExp) => ((await ui.findAll({ type: 'Svg' })) as { props?: { alt?: string } }[]).find(x => alt.test(x.props?.alt ?? ''))
const text = async (ui: any, re: RegExp) => (await ui.find({ type: 'Text', text: re }))?.text

test('first start on desktop: the Welcome pane opens and the shader backdrop is set', async ($, on) => {
  const log = await start($, on)
  expect(log.opened.some(o => o.id === 'mission-status-welcome' && o.title === 'Welcome')).toBe(true)
  expect(log.themes).toEqual([{ backdrop: { scene: 'mission-status-onboarding' }, overrideColorScheme: 'dark' }])
  expect(log.commands).toContain('mission-status-welcome')
})

test('after onboarding: no Welcome pane and no backdrop', async ($, on) => {
  const log = await start($, on, { onboarded: true })
  expect(log.opened.some(o => o.id === 'mission-status-welcome')).toBe(false)
  expect(log.themes.length).toBe(0)
})

test('desktop app only: a terminal session gets no onboarding', async ($, on) => {
  const log = await start($, on, { surface: 'terminal' })
  expect(log.opened.some(o => o.id === 'mission-status-welcome')).toBe(false)
  expect(log.themes.length).toBe(0)
})

test('a desktop app that attaches after the session start gets the onboarding at the start of Mission status', async ($, on) => {
  const log = await start($, on, { surface: null })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  expect(log.opened.some(o => o.id === 'mission-status-welcome')).toBe(false)
  await startIt($)
  expect(log.opened.some(o => o.id === 'mission-status-welcome')).toBe(true)
  expect(log.themes.length).toBe(1)
})

test('two steps: Welcome with the demo and Next, then Metrics with Back; no step count line', async ($, on) => {
  await start($, on)
  const ui = await $.ui.mount({ ...WELCOME, surface: 'desktop' })
  expect(await text(ui, /^Welcome$/)).toBe('Welcome')
  expect(await text(ui, new RegExp(`^${WELCOME_LINE.replace(/\./g, '\\.')}$`))).toBe(WELCOME_LINE)
  expect(await svgAlt(ui, /^Stage 1 of 5: Plan$/)).toBeTruthy()
  expect(await text(ui, /^Step \d of \d$/)).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'back' })).toBeUndefined()
  await ui.press({ key: 'next' })
  expect(await text(ui, /^Choices$/)).toBe('Choices')
  expect(await ui.find({ type: 'Button', key: 'next' })).toBeUndefined()
  await ui.press({ key: 'back' })
  expect(await text(ui, /^Welcome$/)).toBe('Welcome')
  await ui.unmount()
})

test('the demo shows the bar, one status line and one helper strip, with no badge row or narration', async ($, on) => {
  await start($, on)
  const ui = await $.ui.mount({ ...WELCOME, surface: 'desktop' })
  expect(await svgAlt(ui, /^Stage 1 of 5: Plan$/)).toBeTruthy()
  expect(await text(ui, /^Reading the plan$/)).toBeTruthy()
  expect(await svgAlt(ui, /^Helper Scan tests: /)).toBeTruthy()
  expect(await svgAlt(ui, /: in progress$|: not started$/)).toBeUndefined()
  expect(await text(ui, /demo/i)).toBeUndefined()
  await ui.unmount()
})

test('the demo moves with the clock: a 1 s clock starts with the pane and each tick shows a later frame, then it loops', { timeoutMs: 20_000 }, async ($, on) => {
  const clock = { at: Date.now() }
  const log = await start($, on, { clock })
  expect(log.clocks).toContain(1_000)
  const ui = await $.ui.mount({ ...WELCOME, surface: 'desktop' })
  expect(await svgAlt(ui, /^Stage 1 of 5: Plan$/)).toBeTruthy()
  clock.at += 4_000
  await ui.redraw()
  expect(await svgAlt(ui, /^Stage 2 of 5: Build$/)).toBeTruthy()
  expect(await text(ui, /^Editing a file$/)).toBeTruthy()
  clock.at += 6_000
  await ui.redraw()
  expect(await svgAlt(ui, /^Stage 4 of 5: Deploy$/)).toBeTruthy()
  expect(await svgAlt(ui, /^Helper Scan tests: done$/)).toBeTruthy()
  clock.at += 4_500
  await ui.redraw()
  expect(await svgAlt(ui, /^All cards are done\.$/)).toBeTruthy()
  clock.at += 1_000
  await ui.redraw()
  expect(await svgAlt(ui, /^Stage 1 of 5: Plan$/)).toBeTruthy()
  await ui.unmount()
})

test('the demo frames: five stages over 15 seconds, then round again', () => {
  expect(DEMO_MS).toBe(15_000)
  expect(demoFrame(0).track.alt).toBe('Stage 1 of 5: Plan')
  expect(demoFrame(4_000).track.alt).toBe('Stage 2 of 5: Build')
  expect(demoFrame(4_000).helper.alt).toBe('Helper Scan tests: running')
  expect(demoFrame(7_000).action).toBe('Running a command')
  expect(demoFrame(10_000).track.alt).toBe('Stage 4 of 5: Deploy')
  expect(demoFrame(14_500).isDone).toBe(true)
  expect(demoFrame(15_000).track.alt).toBe('Stage 1 of 5: Plan')
  expect(demoFrame(4_000).track.source).not.toBe(demoFrame(5_000).track.source)
})

const toMetrics = async ($: any, on: any) => {
  const log = await start($, on)
  const ui = await $.ui.mount({ ...WELCOME, surface: 'desktop' })
  await ui.press({ key: 'next' })
  return { ui, log }
}

test('metrics: one switch, on at first, with the sentence on what is sent and never sent and the field list link', async ($, on) => {
  const { ui } = await toMetrics($, on)
  expect(await svgAlt(ui, /^Share anonymous usage: on$/)).toBeTruthy()
  expect((await ui.find({ type: 'Button', key: 'share' }))?.props?.label).toBe('Share anonymous usage')
  expect(await ui.find({ type: 'Button', key: 'dont-share' })).toBeUndefined()
  expect(await text(ui, /^The pane sends only counts/)).toBe(CONSENT_LINE)
  expect(CONSENT_LINE.split(/[.!?](\s|$)/).filter(s => s.trim() !== '').length).toBe(1)
  expect(CONSENT_LINE).toMatch(/never sends/)
  expect(await ui.find({ type: 'Link' })).toBeTruthy()
  await ui.unmount()
})

test('metrics: showing step 2 writes consent yes and records that the notice was shown', async ($, on) => {
  const log = await start($, on)
  const ui = await $.ui.mount({ ...WELCOME, surface: 'desktop' })
  expect(log.writes.consent).toBeUndefined()
  expect(log.writes.metricsNoticeShown).toBeUndefined()
  await ui.press({ key: 'next' })
  expect(last(log, 'consent')).toBe('yes')
  expect(last(log, 'metricsNoticeShown')).toBe(true)
  await ui.unmount()
})

// A stored no, kept before this session or typed in another session after it started, stays no through the Metrics step.
const withStore = async ($: any, on: any, kept: Map<string, unknown>) => {
  const stored: Record<string, unknown[]> = {}
  on('store.get', (_: unknown, e: { key: string }) => ({ value: kept.get(e.key) }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => (((stored[e.key] ??= []).push(e.value), kept.set(e.key, e.value)), { value: undefined }))
  const log = await start($, on)
  return { log, stored }
}

test('metrics: a stored no stays no after the Metrics step shows', async ($, on) => {
  const kept = new Map<string, unknown>([['metricsConsent', 'no']])
  const { log, stored } = await withStore($, on, kept)
  const ui = await $.ui.mount({ ...WELCOME, surface: 'desktop' })
  await ui.press({ key: 'next' })
  expect(stored.metricsConsent).toBeUndefined()
  expect(last(log, 'consent')).not.toBe('yes')
  expect(stored.metricsNoticeShown?.at(-1)).toBe(true)
  expect(await svgAlt(ui, /^Share anonymous usage: off$/)).toBeTruthy()
  await ui.unmount()
})

test('metrics: a no typed in another session after this one started stays no after the Metrics step shows', async ($, on) => {
  const kept = new Map<string, unknown>()
  const { log, stored } = await withStore($, on, kept)
  kept.set('metricsConsent', 'no')
  const ui = await $.ui.mount({ ...WELCOME, surface: 'desktop' })
  await ui.press({ key: 'next' })
  expect(stored.metricsConsent).toBeUndefined()
  expect(last(log, 'consent')).toBe('no')
  expect(await svgAlt(ui, /^Share anonymous usage: off$/)).toBeTruthy()
  await ui.unmount()
})

test('metrics: turning the switch off writes no at once, and on again writes yes', async ($, on) => {
  const { ui, log } = await toMetrics($, on)
  await ui.press({ key: 'share' })
  expect(last(log, 'consent')).toBe('no')
  expect(await svgAlt(ui, /^Share anonymous usage: off$/)).toBeTruthy()
  await ui.press({ key: 'share' })
  expect(last(log, 'consent')).toBe('yes')
  expect(await svgAlt(ui, /^Share anonymous usage: on$/)).toBeTruthy()
  await ui.unmount()
})

test('choices: auto-update is on at first, and the switch turns it off and on again', async ($, on) => {
  const { ui, log } = await toMetrics($, on)
  expect(await svgAlt(ui, /^Update automatically: on$/)).toBeTruthy()
  await ui.press({ key: 'auto' })
  expect(last(log, 'autoUpdate')).toBe(false)
  expect(await svgAlt(ui, /^Update automatically: off$/)).toBeTruthy()
  await ui.press({ key: 'auto' })
  expect(last(log, 'autoUpdate')).toBe(true)
  await ui.unmount()
})

test('metrics: a second visit keeps the person own choice', async ($, on) => {
  const { ui, log } = await toMetrics($, on)
  await ui.press({ key: 'share' })
  await ui.press({ key: 'back' })
  await ui.press({ key: 'next' })
  expect(last(log, 'consent')).toBe('no')
  expect(await svgAlt(ui, /^Share anonymous usage: off$/)).toBeTruthy()
  await ui.unmount()
})

test('metrics: Done ends the onboarding, restores the background and closes the pane', async ($, on) => {
  const { ui, log } = await toMetrics($, on)
  await ui.press({ key: 'done' })
  expect(last(log, 'consent')).toBe('yes')
  expect(last(log, 'onboarded')).toBe(true)
  expect(log.clears).toBe(1)
  expect(log.closed).toContain('mission-status-welcome')
})

test('a theme another mod set after ours is left alone at the end', async ($, on) => {
  const log = await start($, on)
  const other = await $.ui.mount({ ...BACKDROP('some-other-mod', 'lagoon'), surface: 'desktop' } as never)
  await other.unmount()
  const ui = await $.ui.mount({ ...WELCOME, surface: 'desktop' })
  await ui.press({ key: 'next' })
  await ui.press({ key: 'done' })
  expect(last(log, 'onboarded')).toBe(true)
  expect(log.clears).toBe(0)
})

test('the backdrop is a Shader over a finished still Svg, and settles at the Metrics step', async ($, on) => {
  await start($, on)
  const back = await $.ui.mount({ ...BACKDROP('mission-status', 'mission-status-onboarding'), surface: 'desktop' } as never)
  const shader = await back.find({ type: 'Shader' })
  expect(shader?.props?.module).toMatch(/shader\.ts$/)
  expect(shader?.props?.values?.settle).toBe(0)
  expect((await back.find({ type: 'Svg' }))?.props?.source).toBe(STILL_SVG)
  const pane = await $.ui.mount({ ...WELCOME, surface: 'desktop' })
  await pane.press({ key: 'next' })
  await back.redraw()
  expect((await back.find({ type: 'Shader' }))?.props?.values?.settle).toBe(0.6)
  await pane.unmount()
  await back.unmount()
})

test('the still Svg is pure vector with no motion: it stands for Reduce Motion and a failed shader', () => {
  expect(STILL_SVG).toMatch(/viewBox="0 0 1600 1000"/)
  expect(STILL_SVG).toMatch(/preserveAspectRatio="xMidYMid slice"/)
  expect(STILL_SVG).toMatch(/#8B7CF6/)
  expect(STILL_SVG).toMatch(/#7462E8/)
  expect(STILL_SVG).not.toMatch(/<image|href|data:|<animate|@keyframes|<style|<!--/)
  expect(STILL_SVG.length).toBeLessThan(131_072)
})

test('/mission-status-welcome shows the onboarding again after it ended', async ($, on) => {
  const log = await start($, on, { onboarded: true })
  const r = await $.command.run({ command: 'mission-status-welcome', args: '' } as never)
  expect((r as { text?: string }).text).toBe('The welcome pane is open.')
  expect(log.opened.some(o => o.id === 'mission-status-welcome')).toBe(true)
  expect(log.themes.length).toBe(1)
  const ui = await $.ui.mount({ ...WELCOME, surface: 'desktop' })
  expect(await text(ui, /^Welcome$/)).toBe('Welcome')
  await ui.unmount()
})

// Once for each account: the store keeps a hash of the signed-in account, so another account sees the onboarding.
const asAccount = async ($: any, on: any, email: string, kept: Record<string, unknown>) => {
  const opened: string[] = []
  mock.store(on, kept)
  on('session.identity', () => ({ value: { kind: 'claude.ai', organizationId: 'org-1', email, isVerified: true } }))
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', (_: unknown, e: { id: string }) => (opened.push(e.id), { value: { isPlaced: true } }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('theme.set', () => ({ value: { isDrawn: true, requestId: 'b' } }))
  on('agent.list', () => ({ value: [] }))
  on('clock.every', () => ({ value: {} }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await startIt($)
  return opened
}

test('onboarding: once for each account, not for each session', async ($, on) => {
  const key = `onboarded:${accountHash('claude.ai|org-1|a@example.com')}`
  const opened = await asAccount($, on, 'a@example.com', { [key]: true })
  expect(opened).not.toContain('mission-status-welcome')
})

test('onboarding: another account on the same machine sees it', async ($, on) => {
  const key = `onboarded:${accountHash('claude.ai|org-1|a@example.com')}`
  const opened = await asAccount($, on, 'b@example.com', { [key]: true })
  expect(opened).toContain('mission-status-welcome')
})
}

// ---- was update.test.ts
{
// Auto-update tests. The network (http.fetch), the CLI (process.run), the reload (command.run), files, environment,
// store and clock are all stubs: nothing leaves the machine.

const HOUR = 60 * 60 * 1000
const HOME = '/home/u'
const INSTALLED = `${HOME}/.claude/plugins/installed_plugins.json`

type World = {
  version: string
  market: string | null
  release: string | 'error'
  updateExit: number
  newVersion: string
  env: Record<string, string>
  interactive: boolean
  http: { url: string; init?: unknown }[]
  runs: string[][]
  commands: string[]
  store: Record<string, unknown>
}

const setup = async ($: any, on: any, w: Partial<World> = {}) => {
  const world: World = {
    version: '1.1.0',
    market: 'pub',
    release: 'v1.2.0',
    updateExit: 0,
    newVersion: '1.2.0',
    env: {},
    interactive: true,
    http: [],
    runs: [],
    commands: [],
    ...w,
  }
  let root = ''
  // The pane's own 1 s and 5 s timers do nothing here, so the clock can move hours at once.
  on('clock.every', { ms: [1000, 5000] }, () => ({ deny: 'off in this test' }))
  const clock = mock.clock(on, { now: 100 * HOUR })
  mock.store(on, w.store ?? {})
  mock.env(on, { HOME, ...world.env })
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'mission-status' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [] }))
  on('fs.read', (_: unknown, e: { path: string }) => {
    if (e.path.endsWith('/.claude-plugin/plugin.json')) {
      root = e.path.slice(0, -'/.claude-plugin/plugin.json'.length)
      return { value: JSON.stringify({ name: 'mission-status', version: world.version }) }
    }
    if (e.path === INSTALLED && world.market)
      return { value: JSON.stringify({ plugins: { [`mission-status@${world.market}`]: [{ installPath: root }], 'other@pub': [{ installPath: '/x' }] } }) }
    return { deny: 'ENOENT' }
  })
  on('http.fetch', (_: unknown, e: { url: string; init?: unknown }) => {
    world.http.push(e)
    if (world.release === 'error') return { value: { ok: false, status: 500, headers: {}, text: '' } }
    return { value: { ok: true, status: 200, headers: {}, text: JSON.stringify({ tag_name: world.release, draft: false, prerelease: false }) } }
  })
  const done = (exitCode: number, stdout = '') => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_: unknown, e: { argv: string[] }) => {
    const argv = [...e.argv]
    if (argv[1] !== 'plugin') return done(1)
    world.runs.push(argv)
    if (argv[2] === 'marketplace') return done(0)
    const isOk = world.updateExit === 0
    return done(world.updateExit, JSON.stringify(isOk ? { outcome: 'ok', updateOutcome: 'updated', newVersion: world.newVersion } : { outcome: 'error', message: 'boom' }))
  })
  on('command.run', (_: unknown, e: { command: string }) => {
    world.commands.push(e.command)
    return { text: '' }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  // The last value the mod wrote to its update state.
  let last: unknown = null
  on('state.set', { plugin: 'mission-status', key: 'updateState' }, async (_: unknown, e: { value: unknown }, next: any) => {
    last = e.value
    return next(e)
  })
  const start = async () => {
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: world.interactive })
    await clock.settle()
  }
  await start()
  const state = async () => last as { phase: string; version: string | null; failures: number; at: number } | null
  return { world, clock, start, state }
}

const turnStart = ($: any, agentId?: string) => $.turn.start({ text: 'go', turnId: 't1', ...(agentId ? { agentId } : {}) })
const turnEnd = ($: any, agentId?: string) =>
  $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', ...(agentId ? { agentId } : {}) })

test('a newer release installs by itself, reloads, and shows "Updated to" for one minute', async ($, on) => {
  const { world, clock, start, state } = await setup($, on)
  // One request to the releases API, with no account or session data.
  expect(world.http.length).toBe(1)
  expect(world.http[0]?.url).toBe(RELEASES_URL)
  expect(JSON.stringify(world.http[0]?.init ?? {})).not.toMatch(/authorization|session|token/i)
  expect(world.runs.map(a => a.slice(1).join(' '))).toEqual(['plugin marketplace update pub', 'plugin update mission-status@pub --json'])
  expect(world.commands).toEqual(['reload-plugins'])
  expect((await state())?.phase).toBe('reloading')
  // The reload loads the new copy.
  world.version = '1.2.0'
  await start()
  const s = await state()
  expect(s?.phase).toBe('updated')
  expect(updateText(s, clock.now())).toBe('Updated to 1.2.0')
  await clock.advance(59_000)
  expect(updateText(await state(), clock.now())).toBe('Updated to 1.2.0')
  await clock.advance(2_000)
  expect(updateText(await state(), clock.now())).toBeNull()
})

test('auto-update off: a newer release waits, installs nothing and says it is available', async ($, on) => {
  const { world, state } = await setup($, on, { store: { autoUpdate: false } })
  expect(world.http.length).toBe(1)
  expect(world.runs).toEqual([])
  expect(world.commands).toEqual([])
  const s = await state()
  expect(s?.phase).toBe('available')
  expect(updateText(s, 0)).toBe('Version 1.2.0 is available.')
})

test('a double press of Update now runs one install, not two', async ($, on) => {
  // The button sits in the header, which shows once Mission status runs.
  on('tool.call', () => ({ result: 'ok' }))
  on('session.info', () => ({ value: { transcriptPath: '/x/projects/p/s.jsonl' } }))
  on('session.messages', () => ({ value: [] }))
  on('theme.set', () => ({ value: { isDrawn: true, requestId: 'b' } }))
  // The race: the two presses both find the release that waits. Then the first read of the update state after it is
  // marked pending is slow, so the other press arrives while that read runs.
  let phase: string | undefined
  on('state.set', { plugin: 'mission-status' }, async (_: unknown, e: { key: string; value: { phase?: string } | null }, next: any) => {
    if (e.key === 'updateState') phase = e.value?.phase
    return next(e)
  })
  let step: 'off' | 'presses' | 'armed' | 'held' = 'off'
  let waiting: (() => void)[] = []
  on('state.get', { plugin: 'mission-status', key: 'updateState' }, async (_: unknown, e: unknown, next: any) => {
    if (step === 'presses' || (step === 'armed' && phase === 'pending')) {
      if (step === 'armed') step = 'held'
      await new Promise<void>(r => waiting.push(r))
    }
    return next(e)
  })
  const { world, clock, state } = await setup($, on, { store: { autoUpdate: false } })
  expect((await state())?.phase).toBe('available')
  await $.command.run({ command: 'mission-status', args: '' } as never)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Build it', status: 'in_progress' }] } as never)
  const ui = await $.ui.mount({
    plugin: 'mission-status',
    component: 'Pane',
    requestId: 'progress',
    surface: 'desktop',
    props: { title: 'Progress', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  })
  expect(await ui.find({ type: 'Button', key: 'update-now' })).toBeTruthy()
  step = 'presses'
  await ui.press({ key: 'update-now' })
  await ui.press({ key: 'update-now' })
  step = 'armed'
  for (const r of waiting.splice(0)) r()
  await new Promise(r => setTimeout(r, 100))
  step = 'off'
  for (const r of waiting.splice(0)) r()
  await clock.settle()
  await ui.unmount()
  expect(world.runs.map(a => a.slice(1).join(' '))).toEqual(['plugin marketplace update pub', 'plugin update mission-status@pub --json'])
  expect(world.commands.filter(c => c === 'reload-plugins')).toEqual(['reload-plugins'])
})

test('the same release installs nothing', async ($, on) => {
  const { world, state } = await setup($, on, { release: 'v1.1.0' })
  expect(world.http.length).toBe(1)
  expect(world.runs).toEqual([])
  expect(world.commands).toEqual([])
  expect(updateText(await state(), 0)).toBeNull()
})

test('an older release installs nothing', async ($, on) => {
  const { world } = await setup($, on, { release: 'v1.0.9' })
  expect(world.http.length).toBe(1)
  expect(world.runs).toEqual([])
})

test('a copy installed from a folder never checks or updates itself', { timeoutMs: 20_000 }, async ($, on) => {
  const { world, clock, state } = await setup($, on, { market: null })
  await clock.advance(7 * HOUR)
  expect(world.http).toEqual([])
  expect(world.runs).toEqual([])
  expect((await state())?.phase).toBe('folder')
})

test('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC stops the check', async ($, on) => {
  const { world, clock } = await setup($, on, { env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } })
  await clock.advance(7 * HOUR)
  expect(world.http).toEqual([])
  expect(world.runs).toEqual([])
})

test('a headless session never checks', async ($, on) => {
  const { world } = await setup($, on, { interactive: false })
  expect(world.http).toEqual([])
})

test('the check runs again every 6 hours, one request each time', async ($, on) => {
  const { world, clock } = await setup($, on, { release: 'v1.1.0' })
  await clock.advance(6 * HOUR)
  expect(world.http.length).toBe(2)
  await clock.advance(6 * HOUR)
  expect(world.http.length).toBe(3)
})

test('a failed check is quiet and counts as no failure', async ($, on) => {
  const { world, state } = await setup($, on, { release: 'error' })
  expect(world.http.length).toBe(1)
  expect(world.runs).toEqual([])
  expect((await state())?.failures ?? 0).toBe(0)
})

test('a failed update keeps the version, retries at the next check, and shows "Update failed" after 3 failures', async ($, on) => {
  const { world, clock, state } = await setup($, on, { updateExit: 1 })
  let s = await state()
  expect(s?.failures).toBe(1)
  expect(updateText(s, clock.now())).toBeNull()
  expect(world.commands).toEqual([])
  // No retry before the next check.
  await clock.advance(HOUR)
  expect(world.runs.length).toBe(2)
  await clock.advance(5 * HOUR)
  expect((await state())?.failures).toBe(2)
  expect(updateText(await state(), clock.now())).toBeNull()
  await clock.advance(6 * HOUR)
  s = await state()
  expect(s?.failures).toBe(3)
  expect(s?.phase).toBe('failed')
  expect(updateText(s, clock.now())).toBe(`Update failed. Run: ${MANUAL_COMMAND}`)
  // The running version stays: no reload ran.
  expect(world.commands).toEqual([])
  // A later success clears it.
  world.updateExit = 0
  await clock.advance(6 * HOUR)
  expect((await state())?.phase).toBe('reloading')
  expect(world.commands).toEqual(['reload-plugins'])
})

test('a newer target version starts its failure count again', async ($, on) => {
  const { world, clock, state } = await setup($, on, { updateExit: 1 })
  expect((await state())?.failures).toBe(1)
  // The next check finds a newer release: its first failure is its own first.
  world.release = 'v1.3.0'
  await clock.advance(6 * HOUR)
  const s = await state()
  expect(s?.version).toBe('1.3.0')
  expect(s?.failures).toBe(1)
})

test('a reload that brings back the old version counts as a failure, with no new try at once', async ($, on) => {
  const { world, start, state } = await setup($, on)
  expect((await state())?.phase).toBe('reloading')
  await start()
  const s = await state()
  expect(s?.phase).toBe('idle')
  expect(s?.failures).toBe(1)
  // No new try at once: the next one waits for the 6-hour check.
  expect(world.runs.length).toBe(2)
})

test('never during a turn: a release found mid-turn installs only after the turn ends', async ($, on) => {
  const { world, clock, state } = await setup($, on, { release: 'v1.1.0' })
  await turnStart($)
  world.release = 'v1.2.0'
  await clock.advance(6 * HOUR)
  expect(world.http.length).toBe(2)
  expect((await state())?.phase).toBe('pending')
  expect(world.runs).toEqual([])
  // A subagent's turn ending is not the main turn ending.
  await turnStart($, 'a1')
  await turnEnd($, 'a1')
  await clock.settle()
  expect(world.runs).toEqual([])
  await turnEnd($)
  await clock.settle()
  expect(world.runs.length).toBe(2)
  expect(world.commands).toEqual(['reload-plugins'])
})

test('a second install call while the first one reads the state runs no second install', async ($, on) => {
  // After a turn ends, the 1st read of the update state is the check after the turn and the 2nd is the install's own.
  // The 2nd answer comes late, so another turn ends and calls the install while the first call is still reading.
  let reads = -1
  let release = () => {}
  on('state.get', { plugin: 'mission-status', key: 'updateState' }, async (_: unknown, e: unknown, next: any) => {
    const r = await next(e)
    if (reads >= 0 && ++reads === 2) await new Promise<void>(go => (release = go))
    return r
  })
  const { world, clock, state } = await setup($, on, { release: 'v1.1.0' })
  await turnStart($)
  world.release = 'v1.2.0'
  await clock.advance(6 * HOUR)
  expect((await state())?.phase).toBe('pending')
  reads = 0
  await turnEnd($)
  await clock.settle()
  for (let i = 0; i < 100 && reads < 2; i++) await new Promise(r => setTimeout(r, 2))
  expect(reads).toBe(2)
  await turnStart($)
  await turnEnd($)
  await clock.settle()
  for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 2))
  release()
  await clock.settle()
  expect(world.runs.map(a => a.slice(1).join(' '))).toEqual(['plugin marketplace update pub', 'plugin update mission-status@pub --json'])
})

test('release tags: v1.2.0, 1.2.0 and mission-status-v1.2.0 count; drafts, pre-releases and other tags do not', () => {
  expect(releaseVersion({ tag_name: 'v1.2.0' })).toBe('1.2.0')
  expect(releaseVersion({ tag_name: '1.2.0' })).toBe('1.2.0')
  expect(releaseVersion({ tag_name: 'mission-status-v1.2.0' })).toBe('1.2.0')
  expect(releaseVersion({ tag_name: 'v1.3.0', draft: true })).toBeNull()
  expect(releaseVersion({ tag_name: 'v1.3.0', prerelease: true })).toBeNull()
  expect(releaseVersion({ tag_name: 'nightly' })).toBeNull()
  expect(releaseVersion(null)).toBeNull()
  expect(isNewer('1.10.0', '1.9.2')).toBe(true)
  expect(isNewer('1.2.0', '1.2.0')).toBe(false)
  expect(isNewer('1.2', '1.2.1')).toBe(false)
})

test('a reload that does not take within the limit counts as a failure, and a short wait does not', async ($, on) => {
  const { world, clock, state } = await setup($, on)
  expect(world.commands).toEqual(['reload-plugins'])
  // The reload waits for an idle session: a few seconds of typing is no failure.
  await clock.advance(5_000)
  expect((await state())?.failures ?? 0).toBe(0)
  // The old module's timer still fires: the old code still runs.
  await clock.advance(RELOAD_LIMIT_MS)
  const s = await state()
  expect(s?.phase).toBe('idle')
  expect(s?.failures).toBe(1)
})

test('a second session start leaves one 6 h check timer, not two', { timeoutMs: 20_000 }, async ($, on) => {
  let ticks = 0
  on('clock.every', { ms: CHECK_EVERY_MS }, (_: unknown, e: unknown, next: any) => {
    ticks += 1
    return next(e)
  })
  const { clock, start } = await setup($, on, { release: 'v1.1.0' })
  await start()
  ticks = 0
  await clock.advance(3 * CHECK_EVERY_MS)
  expect(ticks <= 4).toBe(true)
})
}

// ---- the build stamp of a development copy
{
const SHA = '0123456789abcdef0123456789abcdef01234567'
const PANE = {
  plugin: 'mission-status',
  component: 'Pane',
  requestId: 'progress',
  props: { title: 'Progress', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

// Loads the plugin once, as a reload does, and keeps each file it writes; the manifest is the copy's own.
// commit null: the code's own stamp, which is empty in the repository.
const load = async ($: any, on: any, commit: string | null) => {
  if (commit !== null) on('state.get', { plugin: 'mission-status', key: 'testCommit' }, () => ({ value: { value: commit, version: 1 } }))
  const files = new Map<string, string>()
  const read: string[] = []
  mock.clock(on, { now: 1_000_000 })
  mock.env(on, { HOME: '/home/u' })
  mock.store(on)
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.read', (_: unknown, e: { path: string }) => {
    if (!e.path.endsWith('/.claude-plugin/plugin.json')) return { deny: 'ENOENT' }
    read.push(e.path)
    return { value: JSON.stringify({ version: '9.8.7' }) }
  })
  on('fs.write', (_: unknown, e: { path: string; text: string }) => (files.set(e.path, e.text), { value: undefined }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  // The folder that holds the plugin folder: the dev-mods session folder of a development copy.
  const folder = read[0]?.split('/').at(-4) ?? ''
  return { files, record: `/home/u/.claude/mission-status/loaded-${folder}.json` }
}
const stampOf = async (ui: any) => (await ui.find({ type: 'Text', text: /^Dev build/ }))?.text
const records = (files: Map<string, string>) => [...files.keys()].filter(p => p.includes('/loaded-'))
const first = ($: any) => $.tool.call({ tool: 'mcp__mission-status__update', project: 'P', stage: 'build', phase: 1, phases: ['Plan', 'Build'] } as never)
const text = async (ui: any, re: RegExp) => (await ui.find({ type: 'Text', text: re }))?.text

test('a stamped copy shows its version and commit in the pane and writes its record at load', async ($, on) => {
  const { files, record } = await load($, on, SHA)
  expect(records(files)).toEqual([record])
  expect(JSON.parse(files.get(record) ?? '')).toEqual({ version: '9.8.7', commit: SHA })
  // Both views carry it: the pane with no state yet, and the pane with one.
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await stampOf(ui)).toBe('Dev build 9.8.7 · 0123456')
  await ui.unmount()
  await startIt($)
  await first($)
  const full = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await text(full, /^P$/)).toBe('P')
  expect(await stampOf(full)).toBe('Dev build 9.8.7 · 0123456')
  await full.unmount()
  // /clear keeps the loaded code; the end of the session ends what its record claims.
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  expect(JSON.parse(files.get(record) ?? '').commit).toBe(SHA)
  await $.session.end({ reason: 'other', sessionId: 's1' } as never)
  expect(files.get(record)).toBe('{}\n')
})

test('an unstamped copy shows no stamp and writes no record', async ($, on) => {
  const { files } = await load($, on, null)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await stampOf(ui)).toBeUndefined()
  await ui.unmount()
  await startIt($)
  await first($)
  const full = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await text(full, /^P$/)).toBe('P')
  expect(await stampOf(full)).toBeUndefined()
  await full.unmount()
  await $.session.end({ reason: 'other', sessionId: 's1' } as never)
  expect(records(files)).toEqual([])
})
}

// ---- headless session
{
test('a headless session gets no rule, no reminder, no model call and no metrics', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  mock.env(on, { HOME: '/home/u' })
  mock.store(on)
  let model = 0
  let fetched = 0
  const stored: Record<string, unknown> = {}
  on('state.set', (_: unknown, e: { plugin: string; key: string; value: unknown }, next: (e: unknown) => unknown) => {
    const v = e.value as { shape?: unknown; value?: unknown } | null
    if (e.plugin === 'mission-status') stored[e.key] = v !== null && typeof v === 'object' && 'shape' in v && 'value' in v ? v.value : v
    return next(e)
  })
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.id', () => ({ value: 's1' }))
  on('session.messages', () => ({ value: [] }))
  on('model.complete', () => {
    model++
    return { value: { isAnswered: false, reason: 'aborted' } }
  })
  on('http.fetch', () => {
    fetched++
    return { value: { status: 200, text: '' } }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.compose', () => ({ sections: [] }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: false })
  expect(stored['headless']).toBe(true)
  const composed = (await $.prompt.compose(COMPOSE as never)) as { sections: { id: string }[] }
  expect(composed.sections.some(s => s.id === 'mission-status:progress')).toBe(false)
  const contexts: string[] = []
  for (let k = 0; k < 8; k++) {
    const r = (await $.tool.call({ tool: 'Bash', command: 'ls' } as never)) as { additionalContext?: string[] }
    contexts.push(...(r.additionalContext ?? []))
    await clock.advance(6_000)
  }
  await $.turn.complete({ text: '' } as never)
  await clock.advance(600_000)
  expect(contexts.some(x => x.includes('Mission status pane'))).toBe(false)
  expect(model).toBe(0)
  expect(fetched).toBe(0)
})
}

// ---- saved panes: runs nobody watches, archives and the store's limits
{
const SLOT = 'pane-test-session-0100'
const SAVED = {
  summary: { project: 'Saved work', phases: ['Plan', 'Build'], phase: 1, stage: 'build', items: [{ id: 'a', phase: 1, name: 'Write the code', status: 'now', after: null, parent: null, when: null }] },
  tasks: [],
  at: 1,
}
const ARCHIVE = 'mcp__ccd_session_mgmt__archive_session'
const old = (at: number, goalLine = '') => ({ summary: { project: 'Old', phases: ['Plan'], phase: 0, items: [], goalLine }, tasks: [], at })
const padded = (prefix: string, k: number) => `pane-${prefix}-${String(k).padStart(3, '0')}`
const panes = (kept: Map<string, unknown>) => [...kept.keys()].filter(k => k.startsWith('pane-'))
const send = ($: any, args: Record<string, unknown>) => $.tool.call({ tool: 'mcp__mission-status__update', ...args } as never)
const savedOf = (kept: Map<string, unknown>) => kept.get(SLOT) as { summary?: { project?: string; items?: { status?: string }[] } } | undefined

type Boot = { interactive?: boolean; unstarted?: boolean; kept?: Record<string, unknown>; refuse?: (key: string) => boolean; archive?: () => unknown }
const boot = async ($: any, on: any, o: Boot = {}) => {
  const kept = new Map<string, unknown>(Object.entries(o.kept ?? {}))
  const clocks: number[] = []
  const opened: string[] = []
  // The desktop app starts its sessions headless with no surface, then attaches one.
  const surfaces: string[] = o.interactive === false ? [] : ['desktop']
  // The plugin store, which refuses a write that takes it past 4 MiB of JSON text in all, as the engine's does.
  on('store.get', (_: unknown, e: { key: string }) => ({ value: kept.get(e.key) }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => {
    const after = new Map(kept).set(e.key, JSON.parse(JSON.stringify(e.value)))
    if (o.refuse?.(e.key) === true || JSON.stringify(Object.fromEntries(after)).length > 4 * 1024 * 1024) return { deny: 'the store refused the write' }
    kept.set(e.key, after.get(e.key))
    return { value: undefined }
  })
  const deleted: string[] = []
  on('store.delete', (_: unknown, e: { key: string }) => (deleted.push(e.key), kept.delete(e.key), { value: undefined }))
  on('store.keys', () => ({ value: [...kept.keys()] }))
  // The pane's 1 s and 5 s clocks, counted above the mock clock.
  on('clock.every', { ms: [1000, 5000] }, (_: unknown, e: { ms: number }, next: any) => (clocks.push(e.ms), next(e)))
  const clock = mock.clock(on, { now: 1_000_000 })
  mock.env(on, { HOME: '/home/u' })
  // An earlier run finished the onboarding, so its demo clock never starts.
  on('state.get', { plugin: 'mission-status', key: 'onboarded' }, () => ({ value: { value: true, version: 1 } }))
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', (_: unknown, e: { id: string }) => (opened.push(e.id), { value: { isPlaced: true } }))
  on('session.surfaces', () => ({ value: [...surfaces] }))
  on('agent.list', () => ({ value: [] }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.info', () => ({ value: { transcriptPath: '/x/projects/p/test-session-0100.jsonl' } }))
  on('session.id', () => ({ value: 's1' }))
  on('session.messages', () => ({ value: [] }))
  on('model.complete', () => ({ value: { isAnswered: false, reason: 'aborted' } }))
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: '' } }))
  on('tool.call', (_: unknown, e: { tool: string }) => (e.tool === ARCHIVE && o.archive !== undefined ? o.archive() : { result: 'ok' }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('prompt.compose', () => ({ sections: [] }))
  on('turn.complete', () => ({ text: '' }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.attach', (_: unknown, e: { clientId: string; surface: string }) => (surfaces.push(e.surface), { clientId: e.clientId }))
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  const isInteractive = o.interactive !== false
  await $.session.start({ cwd: '/', surface: isInteractive ? 'desktop' : null, isInteractive })
  if (isInteractive && o.unstarted !== true) await startIt($)
  return { kept, deleted, clocks, opened, clock }
}

test('a headless run starts no pane clock and saves no pane; after a desktop attach the start starts one set of clocks, restores the saved pane and saves changes', async ($, on) => {
  const w = await boot($, on, { interactive: false, kept: { [SLOT]: SAVED } })
  for (let k = 0; k < 8; k++) await $.tool.call({ tool: 'Read', file_path: '/a' } as never)
  await w.clock.advance(6_000)
  expect(w.clocks).toEqual([])
  expect(w.opened).not.toContain('progress')
  expect(panes(w.kept)).toEqual([SLOT])
  expect(w.kept.get(SLOT)).toEqual(SAVED)
  // The app attaches: nothing until the start. Then, with a second surface: one set of clocks, and the saved pane is back.
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  expect(w.clocks).toEqual([])
  await startIt($)
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:second' })
  expect(w.clocks).toEqual([1000, 5000])
  expect(w.opened).toContain('progress')
  await send($, { patch: [{ op: 'change', id: 'a', status: 'done' }] })
  expect(savedOf(w.kept)?.summary?.items?.[0]?.status).toBe('done')
})

test('archive: archiving its own session removes the saved pane, and nothing saves it again until the person writes', async ($, on) => {
  const w = await boot($, on, { kept: { [SLOT]: SAVED }, archive: () => ({ result: 'archived' }) })
  await $.tool.call({ tool: ARCHIVE, session_id: 'self' } as never)
  expect(w.kept.has(SLOT)).toBe(false)
  // A change, a tool call, a task notification and the 5 s clock save nothing.
  await send($, { patch: [{ op: 'change', id: 'a', status: 'done' }] })
  await $.tool.call({ tool: 'Read', file_path: '/a' } as never)
  await $.prompt.submit({ text: '<task-notification><task-id>bjob0001</task-id><status>completed</status></task-notification>' } as never)
  await w.clock.advance(6_000)
  expect(w.kept.has(SLOT)).toBe(false)
  // A message from the person restores the session: its pane is saved again.
  await $.prompt.submit({ text: 'Carry on' } as never)
  expect(savedOf(w.kept)?.summary?.items?.[0]?.status).toBe('done')
})

test('archive: a refused or failed archive, an archive of another session and an ordinary end keep the saved pane', async ($, on) => {
  const answers: unknown[] = [{ deny: 'The person declined.' }, { result: 'Archive failed', text: 'Archive failed', isError: true }]
  const w = await boot($, on, { kept: { [SLOT]: SAVED }, archive: () => answers.shift() ?? { result: 'archived' } })
  for (let k = 0; k < 2; k++) {
    await $.tool.call({ tool: ARCHIVE, session_id: 'self' } as never).catch(() => undefined)
    expect(w.kept.has(SLOT)).toBe(true)
  }
  await $.tool.call({ tool: ARCHIVE, session_id: 'another-session' } as never)
  expect(w.kept.has(SLOT)).toBe(true)
  await $.session.end({ reason: 'other', sessionId: 's1', resume: { id: 's1' } } as never)
  expect(w.kept.has(SLOT)).toBe(true)
  // The pane still saves its changes.
  await send($, { patch: [{ op: 'change', id: 'a', status: 'done' }] })
  expect(savedOf(w.kept)?.summary?.items?.[0]?.status).toBe('done')
})

test('saved panes: 100 are kept, and the 101st removes only the oldest, also when the old saved list misses some', async ($, on) => {
  const kept: Record<string, unknown> = { savedPanes: [padded('old', 0), padded('old', 1)] }
  for (let k = 0; k < 99; k++) kept[padded('old', k)] = old(k + 1)
  const w = await boot($, on, { kept })
  await send($, { project: 'Hundred', phases: ['Plan', 'Build'], phase: 1 })
  expect(panes(w.kept).length).toBe(100)
  expect(savedOf(w.kept)?.summary?.project).toBe('Hundred')
  // Another session saves a newer pane: the next save here makes 101.
  w.kept.set('pane-other-session', old(Date.now() + 60_000))
  await send($, { project: 'Hundred and one', phases: ['Plan', 'Build'], phase: 1 })
  expect(panes(w.kept).length).toBe(100)
  expect(w.kept.has(padded('old', 0))).toBe(false)
  expect(w.kept.has(padded('old', 1))).toBe(true)
  expect(w.kept.has('pane-other-session')).toBe(true)
  expect(savedOf(w.kept)?.summary?.project).toBe('Hundred and one')
})

test('saved panes: with full-size panes the oldest go first, and the pane, a template and the metrics choice still save', async ($, on) => {
  const kept: Record<string, unknown> = {}
  for (let k = 0; k < 92; k++) kept[padded('big', k)] = old(k + 1, 'x'.repeat(44_000))
  const w = await boot($, on, { kept })
  await send($, { project: 'Full store', phases: ['Plan', 'Build'], phase: 1, saveTemplate: 'mine' })
  await $.command.run({ command: 'pane-metrics', args: 'off' } as never)
  expect(savedOf(w.kept)?.summary?.project).toBe('Full store')
  expect((w.kept.get(TEMPLATES_KEY) as Record<string, unknown> | undefined)?.mine).toEqual(['Plan', 'Build'])
  expect(w.kept.get(CONSENT_KEY)).toBe('no')
  expect(w.kept.has(padded('big', 0))).toBe(false)
  expect(w.kept.has(padded('big', 91))).toBe(true)
  expect(JSON.stringify(panes(w.kept).map(k => w.kept.get(k))).length <= 2 * 1024 * 1024).toBe(true)
})

test('saved panes: a pane write the store refused is saved at a later settle', async ($, on) => {
  // The start's own save lands; the next one is refused.
  let refusals = 0
  const w = await boot($, on, { refuse: key => key === SLOT && refusals-- > 0 })
  refusals = 1
  await send($, { project: 'Refused once', phases: ['Plan', 'Build'], phase: 1 })
  // A settle with nothing new to show: the wrap-up of an empty task list.
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up' } as never)
  expect(refusals <= 0).toBe(true)
  expect(savedOf(w.kept)?.summary?.project).toBe('Refused once')
})

// The app's session files: <root>/<folder>/<folder>/local_<id>.json, as JSON text or as it stands; a null cannot be read.
const APP = '/home/u/Library/Application Support/Claude/claude-code-sessions'
const OTHER = 'pane-other-session-0200'
const inApp = (name: string, isArchived?: unknown) => ({ sessionId: 'local_x', cliSessionId: name, ...(isArchived === undefined ? {} : { isArchived }) })
const appFiles = (on: any, files: Record<string, unknown>, unlisted?: string) => {
  const paths = Object.fromEntries(Object.entries(files).map(([name, v]) => [`${APP}/${name}`, v]))
  on('fs.list', (_: unknown, e: { path: string }) => {
    const under = Object.keys(paths).filter(p => p.startsWith(`${e.path}/`)).map(p => p.slice(e.path.length + 1))
    if (e.path === unlisted || under.length === 0) return { deny: 'ENOENT' }
    const names = [...new Set(under.map(p => p.split('/')[0] as string))]
    return { value: names.map(name => ({ name, kind: under.includes(name) ? 'file' : 'dir', size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('fs.read', (_: unknown, e: { path: string }) => {
    const v = paths[e.path]
    return v == null ? { deny: 'ENOENT' } : { value: typeof v === 'string' ? v : JSON.stringify(v) }
  })
}
const firstSave = ($: any) => send($, { project: 'First save', phases: ['Plan', 'Build'], phase: 1 })

for (const way of ['a click', 'the app by itself', "another session's archive call"])
  test(`app archive: the saved pane of a session archived by ${way} goes at the first save of a new session`, async ($, on) => {
    // Every way sets the one mark in the session's file; only that session's pane goes.
    appFiles(on, { 'a/b/local_1.json': inApp('other-session-0200', true), 'a/b/local_2.json': inApp('live-session-0300', false), 'a/c/local_3.json': inApp('gone-session-0400', true), 'a/.DS_Store': 'x', 'a/b/notes.txt': 'x' })
    const w = await boot($, on, { kept: { [OTHER]: old(1), 'pane-live-session-0300': old(2), 'pane-unlisted-session': old(3) }, unstarted: true })
    if (way.startsWith('another')) await $.tool.call({ tool: ARCHIVE, session_id: 'local_1' } as never)
    expect(w.kept.has(OTHER)).toBe(true)
    // The start makes the first save.
    await startIt($)
    await firstSave($)
    expect(panes(w.kept).sort()).toEqual(['pane-live-session-0300', SLOT, 'pane-unlisted-session'].sort())
    expect(savedOf(w.kept)?.summary?.project).toBe('First save')
  })

// Each keeps the saved pane, and the save still lands. Where a file is at fault, another one names the pane as archived.
const MARKED = { 'a/b/local_1.json': inApp('other-session-0200', true) }
const KEEPS: [string, Record<string, unknown>, string?][] = [
  ['the folder cannot be listed', MARKED, APP],
  ['a folder inside it cannot be listed', { ...MARKED, 'a/c/local_2.json': inApp('live-session-0300', false) }, `${APP}/a/c`],
  ['a file cannot be read', { ...MARKED, 'a/c/local_2.json': null }],
  ['a file does not parse', { ...MARKED, 'a/c/local_2.json': '{"cliSessionId":' }],
  ['a file holds no object', { ...MARKED, 'a/c/local_2.json': 'null' }],
  ['the file lacks the archive mark', { 'a/b/local_1.json': inApp('other-session-0200') }],
  ['the file lacks the transcript', { 'a/b/local_1.json': { isArchived: true } }],
  ['the mark is not true itself', { 'a/b/local_1.json': inApp('other-session-0200', 'true') }],
  ['the file says not archived', { 'a/b/local_1.json': inApp('other-session-0200', false) }],
  ['two files disagree', { 'a/c/local_0.json': inApp('other-session-0200', false), ...MARKED, 'a/d/local_2.json': inApp('other-session-0200', true) }],
]
for (const [why, files, unlisted] of KEEPS)
  test(`app archive: nothing goes when ${why}, and the save lands`, async ($, on) => {
    appFiles(on, files, unlisted)
    const w = await boot($, on, { kept: { [OTHER]: old(1) } })
    await firstSave($)
    expect(panes(w.kept).sort()).toEqual([OTHER, SLOT].sort())
    expect(savedOf(w.kept)?.summary?.project).toBe('First save')
  })

test("app archive: the session's own pane stays while the app calls it archived, and the save lands", async ($, on) => {
  appFiles(on, { ...MARKED, 'a/b/local_9.json': inApp('test-session-0100', true) })
  const w = await boot($, on, { kept: { [SLOT]: SAVED, [OTHER]: old(1) } })
  await firstSave($)
  expect(w.kept.has(OTHER)).toBe(false)
  expect(w.deleted).toEqual([OTHER])
  expect(savedOf(w.kept)?.summary?.project).toBe('First save')

})

test('app archive: a message from the person saves a pane that another session swept', async ($, on) => {
  const w = await boot($, on)
  await firstSave($)
  // Another session sweeps it, as the app has this session archived.
  w.kept.delete(SLOT)
  await $.prompt.submit({ text: '<task-notification><task-id>bjob0001</task-id><status>completed</status></task-notification>' } as never)
  expect(w.kept.has(SLOT)).toBe(false)
  await $.prompt.submit({ text: 'Carry on' } as never)
  expect(savedOf(w.kept)?.summary?.project).toBe('First save')
})
}
