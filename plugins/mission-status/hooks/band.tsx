import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, RenderChildren } from 'claude-code'
import { GOAL_METER_W, LIVE_H, checkIconSvg, goalMeterSvg, liveWordSvg, liveWordWidth } from './bars'
import { argsOf, checkGoals, goalEta, mergeGoals, refusalOf } from './model'
import { boardTotal, boardWords, change, counterWords, figure, mergePanels, progressWords, tableLines, verdictOf } from './panels'
import { savePane } from './store'
import { PANELS_PROPERTY } from './update-schema'
import type { Goal, GoalAct, Panel } from '../types'

// The goal row: one line per goal of the session, in the band above the chat box, so the counts show with no pane.
// Its own tool and its own stored value: the row needs no start of the pane. It draws only what the agent's last goals
// call holds; the ETA is a clock time worked out from how fast the goal's items closed (goalEta), so nothing ticks.
// Under the goal in work, an action line says in one word what the session and each helper do now (Thinking, Coding,
// Testing...) and for how long, counted each second; with more than one at work they take turns every ACTOR_S seconds,
// and a new word slides in. It shows only while a turn runs. The last line says how fresh the counts are, also counted.
const goalsAtom = atom({ plugin: 'mission-status', key: 'goals' } as const, [] as Goal[])
const goalsAtAtom = atom({ plugin: 'mission-status', key: 'goalsAt' } as const, 0)
const actsAtom = atom({ plugin: 'mission-status', key: 'goalActs' } as const, [] as GoalAct[])
// The Dashboard tab's panels: the same stored list the pane's update tool and a job's PANEL: lines write.
const panelsAtom = atom({ plugin: 'mission-status', key: 'panels' } as const, [] as Panel[])
// The age of the counts as shown ("12s ago"): the ager writes it only when the text changes, so the row redraws once a
// second for the first minute and once a minute after that.
const ageAtom = atom({ plugin: 'mission-status', key: 'goalAge' } as const, '')
// The second the clock is at while a turn runs: each write redraws the action line's timer.
const secondAtom = atom({ plugin: 'mission-status', key: 'goalSecond' } as const, 0)
const turnOpen = atom({ plugin: 'mission-status', key: 'turnOpen' } as const, false as boolean)
const now = atom({ plugin: 'mission-status', key: 'now' } as const, 0)

// Below this many cells the meter goes and the name, the count and the ETA stay.
export const METER_MIN_COLUMNS = 56
// Below this many cells the widgets stack one to a line and a table turns into short blocks, one per row.
export const NARROW_COLUMNS = 60
// The widgets draw at most this many lines under the goals, the blank lines included.
export const ROW_MAX_LINES = 14
const METER_COLUMNS = 11
const COUNT_COLUMNS = 10
const ETA_COLUMNS = 12
// An actor with no new action for ACT_KEEP_MS leaves the action line; actors take turns every ACTOR_S seconds.
export const ACT_KEEP_MS = 90_000
export const ACTOR_S = 3
const MAX_ACTS = 4

const DAY_MS = 24 * 60 * 60 * 1000
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const dayOf = (at: number) => new Date(at).toDateString()
const weekday = (at: number) => new Date(at).toLocaleDateString([], { weekday: 'short' })

// The words of one goal's line, kept apart from the drawing so a test reads them as a person does.
export type GoalLine = { name: string; about: string | null; count: string; eta: string; state: 'open' | 'done' | 'unknown'; done: number; of: number | null; active: boolean }
export function goalLineOf(g: Goal, at: number): GoalLine {
  const done = g.of === null ? 0 : g.of - g.left
  const active = g.active === true
  if (g.left === 0) return { name: g.name, about: g.about ?? null, count: 'Done', eta: '', state: 'done', done, of: g.of, active: false }
  // The column header says Left, so the cell is the figure alone.
  const count = g.of === null ? `${g.left}` : `${g.left} of ${g.of}`
  const eta = goalEta(g, at)
  // No close yet: no pace, so the ETA cell stays empty rather than repeat a word on every line.
  if (eta === null) return { name: g.name, about: g.about ?? null, count, eta: '–', state: 'unknown', done, of: g.of, active }
  const day = at > 0 && dayOf(eta) !== dayOf(at) ? `${eta - at < 7 * DAY_MS ? weekday(eta) : new Date(eta).toLocaleDateString()} ` : ''
  return { name: g.name, about: g.about ?? null, count, eta: `${day}${clock(eta)}`, state: 'open', done, of: g.of, active }
}

// The Dashboard widgets the row draws under the goals, in the order they came: a counter and a status board are small
// and go two to a line; a progress widget and a table take a line of their own, the full width.
export const ROW_KINDS: readonly Panel['kind'][] = ['counter', 'progress', 'board', 'table']
export function rowWidgetLines(panels: readonly Panel[], narrow = false): Panel[][] {
  const lines: Panel[][] = []
  for (const p of panels) {
    if (!ROW_KINDS.includes(p.kind)) continue
    const last = lines[lines.length - 1]
    const small = p.kind === 'counter' || p.kind === 'board'
    if (!narrow && small && last !== undefined && last.length === 1 && ((last[0] as Panel).kind === 'counter' || (last[0] as Panel).kind === 'board')) last.push(p)
    else lines.push([p])
  }
  return lines
}

// A table at a narrow width: one block per row, its name over each column named beside its figure, so no figure goes.
export function tableBlocks(p: Panel): { name: string; text: string; strong: boolean }[] {
  const columns = p.columns ?? []
  const derived = p.derived ?? null
  const { rows, total } = tableLines(p)
  const block = (x: (typeof rows)[number], strong: boolean) => {
    const verdict = verdictOf(p.better, x.derived)
    const parts = x.values.map((v, j) => `${columns[j] ?? ''} ${figure(v)}`.trim())
    if (derived !== null) parts.push(`${derived.name} ${change(x.derived)}${derived.op === 'percent' && x.derived !== null ? '%' : ''}${verdict === null ? '' : verdict === 'better' ? ' ✓' : ' ✕'}`)
    return { name: x.name, text: parts.join(' · '), strong }
  }
  return [...rows.map(x => block(x, false)), ...(rows.length > 1 && total !== null ? [block(total, true)] : [])]
}

// The one line a collapsed widget keeps beside its title.
export function widgetSummary(p: Panel): string {
  if (p.kind === 'counter') {
    const w = counterWords(p)
    return w.change === null ? w.value : `${w.value} · ${w.change}`
  }
  if (p.kind === 'progress') {
    const words = progressWords(p)
    return (words.find(x => x.isTotal) ?? words[0])?.text ?? ''
  }
  if (p.kind === 'board') return boardTotal(p)
  const n = (p.rows ?? []).length
  return `${n} ${n === 1 ? 'row' : 'rows'}`
}

// How many lines a widget takes drawn whole: its title, then its figures. A narrow table block is a name line and a
// figure line that wraps inside the row's side padding, so it counts the rows it wraps to.
export function widgetHeight(p: Panel, columns: number): number {
  if (p.kind === 'counter') return 1 + (counterWords(p).change === null ? 1 : 2)
  if (p.kind === 'progress') return 1 + progressWords(p).length
  if (p.kind === 'board') return 1 + (p.things ?? []).length + (boardTotal(p) === '' ? 0 : 1)
  if (columns >= NARROW_COLUMNS) return 2 + tableLines(p).rows.length + (tableLines(p).total !== null && (p.rows ?? []).length > 1 ? 1 : 0)
  const room = Math.max(1, columns - 2)
  return 1 + tableBlocks(p).reduce((n, x) => n + 1 + Math.max(1, Math.ceil(x.text.length / room)), 0)
}

export type WidgetGroup = { panels: Panel[]; collapsed: boolean; height: number }
// The lines the widget block draws: a blank line above it, a collapsed widget one line, a whole widget its height, and a
// blank line after each whole widget that has another below it.
export function planHeight(lines: readonly WidgetGroup[]): number {
  return (lines.length === 0 ? 0 : 1) + lines.reduce((n, l, k) => n + l.height + (l.collapsed || k === lines.length - 1 ? 0 : 1), 0)
}
// Every widget line starts collapsed, so each shows its title and summary (at most MAX_PANELS lines, which fit the cap);
// the lines left in ROW_MAX_LINES then open, in order, to their whole size.
export function rowWidgetPlan(panels: readonly Panel[], columns: number): WidgetGroup[] {
  const lines: WidgetGroup[] = rowWidgetLines(panels, columns < NARROW_COLUMNS).map(g => ({ panels: g, collapsed: true, height: 1 }))
  lines.forEach((l, k) => {
    const whole = { ...l, collapsed: false, height: Math.max(...l.panels.map(p => widgetHeight(p, columns))) }
    const tried = lines.map((x, j) => (j === k ? whole : x))
    if (planHeight(tried) <= ROW_MAX_LINES) lines[k] = whole
  })
  return lines
}

// The goal the live line sits under: each goal the agent marked active, else the first goal with items left.
export function liveGoals(goals: readonly Goal[]): Set<string> {
  const marked = goals.filter(g => g.active === true && g.left > 0)
  const first = goals.find(g => g.left > 0)
  return new Set((marked.length > 0 ? marked : first === undefined ? [] : [first]).map(g => g.name))
}

// What a tool call does, as one plain word: the kind of work, never the command. null for bookkeeping calls.
export function verbOf(tool: string, input: Record<string, unknown>): string | null {
  if (tool === 'ToolSearch' || tool.startsWith('mcp__ccd_') || tool.startsWith('mcp__mission-status__')) return null
  switch (tool) {
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return 'Coding'
    case 'Read':
    case 'Grep':
    case 'Glob':
    case 'LS':
      return 'Reading'
    case 'Agent':
    case 'Task':
      return 'Delegating'
    case 'WebSearch':
    case 'WebFetch':
      return 'Researching'
    case 'AskUserQuestion':
      return 'Waiting for you'
    case 'Skill':
      return 'Planning'
    case 'Bash': {
      const said = `${String(input.command ?? '')} ${String(input.description ?? '')}`.toLowerCase()
      if (/\btests?\b|\bjest\b|\bvitest\b|\bpytest\b|--test\b/.test(said)) return 'Testing'
      if (/\b(tsc|build|compile|validate|lint|check)\b/.test(said)) return 'Building'
      if (/\bgit (push|commit)\b|\bgh pr\b|\bship\b/.test(said)) return 'Shipping'
      return 'Running'
    }
  }
  if (tool.startsWith('mcp__Claude_Browser__') || tool.startsWith('mcp__claude-in-chrome__') || tool.startsWith('mcp__computer-use__')) return 'Browsing'
  return 'Working'
}

// The action line's list after one action: one entry per actor, the newest first, none older than ACT_KEEP_MS. An
// actor that keeps the same word keeps the time it started, so the timer counts the whole stretch.
export function withAct(acts: readonly GoalAct[], act: { who: string | null; text: string; at: number }): GoalAct[] {
  const was = acts.find(a => a.who === act.who)
  const since = was !== undefined && was.text === act.text ? was.since : act.at
  return [{ ...act, since }, ...acts.filter(a => a.who !== act.who && act.at - a.at < ACT_KEEP_MS)].slice(0, MAX_ACTS)
}

// A stretch of time as the timer shows it: 8s, 1m 12s, 1h 4m.
export function spanText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

// What the action line shows at this second: one actor at a time, the session first, each for ACTOR_S seconds.
export function liveAct(acts: readonly GoalAct[], at: number): { word: string; time: string } | null {
  const fresh = acts.filter(a => at - a.at < ACT_KEEP_MS)
  if (fresh.length === 0) return null
  const ordered = [...fresh].sort((a, b) => (a.who === null ? -1 : b.who === null ? 1 : 0))
  const act = ordered[Math.floor(at / 1000 / ACTOR_S) % ordered.length] as GoalAct
  return { word: act.who === null ? act.text : `${act.who}: ${act.text}`, time: spanText(at - act.since) }
}

// How long ago the counts came: seconds for the first minute, then minutes, then hours and minutes.
export function ageText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  return `${Math.floor(m / 60)}h ${m % 60}m ago`
}

// The freshness line: live while a turn runs, else how old the counts are and what the next ones wait for.
export function freshText(isWorking: boolean, age: string): string {
  if (isWorking) return age === '' ? 'Live' : `Live · updated ${age}`
  return age === '' ? 'Waits for the next turn' : `Updated ${age} · waits for the next turn`
}

// The ager: one clock while the row has goals, for the age and the action line's timer; it stops when the row is hidden.
let ager: { cancel(): void } | null = null
async function startAger($: EngineInterface): Promise<void> {
  const step = async () => {
    const at = await read($, goalsAtAtom).catch(() => 0)
    const shown = (await read($, goalsAtom).catch(() => [])).length > 0
    if (!shown || at === 0) {
      ager?.cancel()
      ager = null
      await update($, ageAtom, () => '').catch(() => undefined)
      return
    }
    const t = Date.now()
    const text = ageText(t - at)
    if ((await read($, ageAtom).catch(() => '')) !== text) await update($, ageAtom, () => text).catch(() => undefined)
    // While a turn runs the action line's timer moves each second.
    if (await read($, turnOpen).catch(() => false)) await update($, secondAtom, () => Math.floor(t / 1000)).catch(() => undefined)
  }
  await step()
  if (ager === null && (await read($, goalsAtom).catch(() => [])).length > 0) ager = $.clock.every(1000, () => void step())
}

// A reload or a new start: the ager comes back for a row that still has goals.
export async function resumeAger($: EngineInterface): Promise<void> {
  ager?.cancel()
  ager = null
  await startAger($)
}

export const GOALS_TOOL = 'mcp__mission-status__goals'
// The row is the default mode: every interactive session gets this rule; the pane is the other mode, by /mission-status.
export const GOALS_RULE_ID = 'mission-status:goals'
export const GOALS_RULE =
  'Goal row: when the work has goals with items you can count, keep the row above the chat box current with ' +
  'mcp__mission-status__goals. Send every goal each time a count moves: name, about (one short sentence on what it ' +
  'delivers), left, of, and active on the goal the work is on now. Send no ETA: the row works it out. Send [] when the ' +
  'work is done. A short answer with nothing to count needs no row.'
export const GOALS_SCHEMA: Parameters<EngineInterface['tool']['register']>[0] = {
  name: 'goals',
  description:
    'The goal row above the chat box: the goals of this session, one line each, the items left of a total. Send the ' +
    'whole list each time a count moves; [] hides the row. name is a plain outcome in Title Case, one to four words, ' +
    'never an id. about is one short sentence on what the goal delivers, under its name. left is the items still to ' +
    'do; of is the total, when a fixed total exists. active marks the goal the ' +
    'work is on now: the live line of what the session and its helpers do shows under it. The row works out each ETA ' +
    'from how fast items close, so send no time. It needs no pane. panels are the Dashboard readouts, the same as the ' +
    "pane's update tool takes; send goals, panels or both.",
  inputSchema: {
    type: 'object',
    properties: {
      goals: {
        type: 'array',
        items: {
          type: 'object',
          properties: { name: { type: 'string' }, about: { type: 'string' }, left: { type: 'number' }, of: { type: 'number' }, active: { type: 'boolean' } },
          required: ['name', 'left'],
        },
      },
      panels: PANELS_PROPERTY,
    },
  },
}

// Registered at every session start: the row works in a session that never starts the pane.
export async function registerGoalsTool($: EngineInterface): Promise<void> {
  await $.tool.register(GOALS_SCHEMA)
  await resumeAger($)
}

const helperNames = new Map<string, string>()

async function noteAct($: EngineInterface, agentId: string | undefined, text: string | null): Promise<void> {
  try {
    if (text === null || (await read($, goalsAtom)).length === 0) return
    const who = agentId === undefined ? null : await helperName($, agentId)
    const at = Date.now()
    await update($, actsAtom, acts => withAct(acts ?? [], { who, text, at }))
  } catch {}
}

async function helperName($: EngineInterface, agentId: string): Promise<string> {
  const known = helperNames.get(agentId)
  if (known !== undefined) return known
  const found = (await $.agent.list().catch(() => [])).find(a => a.id === agentId)
  const name = found?.description?.trim() || 'Helper'
  helperNames.set(agentId, name)
  return name
}

export function registerBand(on: On): void {
  on('tool.call', { tool: GOALS_TOOL }, async ($, e) => {
    const args = argsOf(e as unknown as Record<string, unknown>)
    if (args.goals === undefined && args.panels === undefined) return { deny: refusalOf(['send goals, panels or both']) }
    // Both are checked before either is written, so a bad panel refuses the whole call.
    const errors = [
      ...(args.goals === undefined ? [] : checkGoals(args.goals)),
      ...(args.panels === undefined ? [] : mergePanels(await read($, panelsAtom), args.panels).errors),
    ]
    if (errors.length > 0) return { deny: refusalOf(errors) }
    // A script's panel that landed since the check can fill the list: the reply names what then did not fit.
    let left = ''
    if (args.panels !== undefined)
      await update($, panelsAtom, old => {
        const merged = mergePanels(old ?? [], args.panels)
        left = merged.errors.length === 0 ? '' : ` Not shown: ${merged.errors.join('; ')}.`
        return merged.panels
      })
    // The pane's saved copy follows, so an app restart keeps the widgets the row shows (a no-op while no pane is started).
    if (args.panels !== undefined) await savePane($).catch(() => undefined)
    if (args.goals === undefined) return { result: `The panels are saved.${left}` }
    const at = Date.now()
    const written = await update($, goalsAtom, old => mergeGoals(old ?? [], args.goals as unknown[], at))
    await update($, goalsAtAtom, () => at)
    await startAger($)
    const lines = (written ?? []).map(g => goalLineOf(g, at))
    return { result: `${lines.length === 0 ? 'The goal row is hidden.' : `The goal row shows: ${lines.map(l => `${l.name}: ${l.count}${l.eta === '' ? '' : ` · ${l.eta}`}`).join('; ')}.`}${left}` }
  })

  // Every tool call of the session and its helpers sets that actor's word; nothing else changes.
  on('tool.call', { tool: /^(?!mcp__mission-status__goals$)/ }, async ($, e, next) => {
    await noteAct($, e.agentId, verbOf(String(e.tool), argsOf(e as unknown as Record<string, unknown>)))
    return next(e)
  }).catch(($, e, next) => (next.called ? undefined : next(e)) as never)

  // Each model request of a turn, the session's or a helper's: that actor is thinking until its next tool call.
  on('turn.step', async function* ($, e, next) {
    await noteAct($, e.agentId, 'Thinking')
    return yield* next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const goals = await read($, goalsAtom)
    if (e.props.hasSurvey || goals.length === 0) return next(e)
    const plan = rowWidgetPlan(await read($, panelsAtom), e.props.bodyColumns)
    const narrow = e.props.bodyColumns < NARROW_COLUMNS
    const at = Math.max(await read($, now), Date.now())
    const lines = goals.map(g => goalLineOf(g, at))
    const live = liveGoals(goals)
    const isWorking = e.props.isWorking || (await read($, turnOpen))
    // Read so the timer redraws each second while a turn runs.
    const second = await read($, secondAtom)
    const doing = isWorking ? liveAct(await read($, actsAtom), Math.max(at, second * 1000)) : null
    const fresh = freshText(isWorking, await read($, ageAtom))
    const hasMeter = e.props.bodyColumns >= METER_MIN_COLUMNS
    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const Svg = 'Svg' in ui ? ui.Svg : null
    // The meter: the pane's segmented bar where a surface draws pictures, else the same marks in text.
    const meter = (l: GoalLine) => {
      if (l.of === null) return null
      if (Svg !== null) return <Svg source={goalMeterSvg(l.done, l.of)} alt={`${l.done} of ${l.of} done`} width={GOAL_METER_W} height={6} />
      const cells = Math.min(l.of, 10)
      const full = Math.round((cells * l.done) / l.of)
      return <Text color={l.state === 'done' ? 'success' : 'suggestion'}>{'▰'.repeat(full)}<Text color="subtle">{'▱'.repeat(cells - full)}</Text></Text>
    }
    // One row shape for the header and every goal, so the columns line up.
    const cells = (name: RenderChildren, bar: RenderChildren, left: RenderChildren, eta: RenderChildren) => (
      <Box flexDirection="row" alignItems="center" columnGap={2}>
        <Box flexGrow={1} flexShrink={1} minWidth={8}>{name}</Box>
        {hasMeter ? <Box width={METER_COLUMNS} alignItems="center">{bar}</Box> : null}
        <Box width={COUNT_COLUMNS} justifyContent="flex-end">{left}</Box>
        <Box width={ETA_COLUMNS} justifyContent="flex-end">{eta}</Box>
      </Box>
    )
    // One widget: its title, then its figures in the Dashboard tab's own words (panels.ts).
    const widget = (p: Panel, width: string, collapsed: boolean) => {
      const key = `row-panel-${p.id}`
      if (collapsed)
        return (
          <Box key={key} width={width} flexShrink={1} minWidth={0} flexDirection="row" columnGap={2}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text size="caption" color="subtle" weight="medium" wrap="truncate-end">{p.title}</Text>
            </Box>
            <Text size="caption" tabular>{widgetSummary(p)}</Text>
          </Box>
        )
      const figures = (): RenderChildren => {
        if (p.kind === 'counter') {
          const w = counterWords(p)
          return [
            <Text key={`${key}-value`} weight="semibold" tabular>{w.value}</Text>,
            w.change === null ? null : (
              <Text key={`${key}-change`} size="caption" color={w.verdict === 'better' ? 'success' : w.verdict === 'worse' ? 'error' : 'subtle'} tabular>{w.change}</Text>
            ),
          ]
        }
        if (p.kind === 'progress')
          return progressWords(p).map((x, k) => (
            <Box key={`${key}-part-${k}`} flexDirection="row" alignItems="center" columnGap={2}>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text size="caption" wrap="truncate-end" weight={x.isTotal ? 'semibold' : undefined}>{x.name}</Text>
              </Box>
              {Svg !== null && hasMeter ? <Svg source={goalMeterSvg(x.n, x.m)} alt={`${x.name}: ${x.text}`} width={GOAL_METER_W} height={6} /> : null}
              <Text size="caption" tabular weight={x.isTotal ? 'semibold' : undefined}>{x.text}</Text>
            </Box>
          ))
        if (p.kind === 'table' && narrow)
          return tableBlocks(p).map((x, k) => (
            <Box key={`${key}-block-${k}`} flexDirection="column">
              <Text size="caption" wrap="truncate-end" weight={x.strong ? 'semibold' : undefined}>{x.name}</Text>
              <Text size="caption" color="subtle" tabular>{x.text}</Text>
            </Box>
          ))
        if (p.kind === 'table') {
          // The Dashboard's table: a header, a row each, then the total, with its derived column last.
          const columns = p.columns ?? []
          const derived = p.derived ?? null
          const { rows, total } = tableLines(p)
          const cols = columns.length + (derived === null ? 0 : 1)
          const cell = (text: string, k: string, color?: string, strong?: boolean) => (
            <Box key={k} width={`${Math.floor(70 / cols)}%`} flexShrink={0} flexDirection="row" justifyContent="flex-end" minWidth={0}>
              <Text size="caption" color={color ?? 'subtle'} weight={strong === true ? 'semibold' : undefined} tabular wrap="truncate-end">{text}</Text>
            </Box>
          )
          const line = (name: string, cells: RenderChildren, k: string, strong?: boolean) => (
            <Box key={k} flexDirection="row" alignItems="center" columnGap={1} minWidth={0}>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text size="caption" wrap="truncate-end" weight={strong === true ? 'semibold' : undefined}>{name}</Text>
              </Box>
              {cells}
            </Box>
          )
          const row = (x: (typeof rows)[number], k: string, strong?: boolean) => {
            const verdict = verdictOf(p.better, x.derived)
            return line(x.name, [
              ...x.values.map((v, j) => cell(x.blank?.[j] === true ? '' : figure(v), `${k}-${j}`, 'text', strong)),
              derived === null ? null : cell(`${change(x.derived)}${derived.op === 'percent' && x.derived !== null ? '%' : ''}${verdict === null ? '' : verdict === 'better' ? ' ✓' : ' ✕'}`, `${k}-derived`, verdict === 'better' ? 'success' : verdict === 'worse' ? 'error' : 'text', strong),
            ], k, strong)
          }
          return [
            line('', [...columns, ...(derived === null ? [] : [derived.name])].map((c, j) => cell(c, `${key}-head-${j}`)), `${key}-head`),
            ...rows.map((x, k) => row(x, `${key}-row-${k}`)),
            rows.length > 1 && total !== null ? row(total, `${key}-total`, true) : null,
          ]
        }
        return [
          ...boardWords(p).map((x, k) => (
            <Box key={`${key}-thing-${k}`} flexDirection="row" alignItems="center" columnGap={1}>
              {Svg !== null ? <Svg source={checkIconSvg(x.icon)} alt={x.word} width={12} height={12} /> : null}
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text size="caption" wrap="truncate-end">{x.name}</Text>
              </Box>
              <Text size="caption" color={x.color ?? 'subtle'}>{x.word}</Text>
            </Box>
          )),
          boardTotal(p) === '' ? null : (
            <Text key={`${key}-total`} size="caption" color="subtle">{boardTotal(p)}</Text>
          ),
        ]
      }
      return (
        <Box key={key} width={width} flexShrink={1} minWidth={0} flexDirection="column">
          <Text size="caption" color="subtle" weight="medium" wrap="truncate-end">{p.title}</Text>
          {figures()}
        </Box>
      )
    }
    const head = (text: string) => (
      <Text size="caption" color="subtle" weight="medium">
        {text}
      </Text>
    )
    return (
      <Box flexDirection="column" paddingX={1} rowGap={1}>
        {cells(head('Goal'), head('Progress'), head('Left'), head('ETA'))}
        {lines.map(l => (
          <Box key={l.name} flexDirection="column">
            {cells(
              <Text wrap="truncate-end" color={l.state === 'done' ? 'subtle' : 'text'} weight="medium">
                {l.name}
              </Text>,
              meter(l),
              <Text tabular color={l.state === 'done' ? 'success' : 'text'}>
                {l.count}
              </Text>,
              <Text tabular color="subtle">
                {l.eta}
              </Text>,
            )}
            {l.about === null ? null : (
              <Text size="caption" color="subtle" wrap="truncate-end">
                {l.about}
              </Text>
            )}
            {doing !== null && live.has(l.name) ? (
              <Box flexDirection="row" alignItems="center" columnGap={1}>
                {Svg !== null ? (
                  <Svg source={liveWordSvg(doing.word)} alt={doing.word} width={liveWordWidth(doing.word)} height={LIVE_H} />
                ) : (
                  <Text size="caption" color="suggestion">
                    {doing.word}
                  </Text>
                )}
                <Text size="caption" color="subtle" tabular>
                  {doing.time}
                </Text>
              </Box>
            ) : null}
          </Box>
        ))}
        {plan.length === 0 ? null : (
          <Box flexDirection="column">
            {plan.map((line, k) => (
              <Box key={`row-panels-${line.panels.map(p => p.id).join('-')}`} flexDirection="row" columnGap={2} alignItems="flex-start" marginBottom={line.collapsed || k === plan.length - 1 ? 0 : 1}>
                {line.panels.map(p => widget(p, p.kind === 'progress' || p.kind === 'table' || line.panels.length === 1 ? '100%' : '48%', line.collapsed))}
              </Box>
            ))}
          </Box>
        )}
        <Box justifyContent="flex-end">
          <Text size="caption" color="subtle">
            {isWorking ? <Text color="success">{'● '}</Text> : null}
            {fresh}
          </Text>
        </Box>
      </Box>
    )
  })
}
