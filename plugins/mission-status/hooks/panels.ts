import type { Count, Panel, PanelDerived, PanelKind, PanelPart, PanelRow, PanelState, PanelThing } from '../types'
import { bytesOf, cap, clip, num, str } from './model'

// Panels: readouts of values on the Dashboard tab, kept apart from the progress cards (a step of work) and the watches
// (a wait). The agent sends them with the update tool; a background script prints them as PANEL: lines. Both come
// through mergePanels. The sender gives raw values; everything else the tab shows is worked out here.

export const PANEL_KINDS: readonly PanelKind[] = ['counter', 'progress', 'table', 'board']
export const PANEL_STATES: readonly PanelState[] = ['up', 'degraded', 'down']
// The caps: panels in the list, the size of one as JSON, its rows (or parts, or things) and a table's raw columns.
export const MAX_PANELS = 12
export const PANEL_BYTES = 4 * 1024
export const MAX_ROWS = 40
export const MAX_COLUMNS = 4
// A value past this size cannot be shown to two decimals, so it is refused.
const MAX_VALUE = 1e12

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isValue = (v: unknown) => v === undefined || v === null || (num(v) !== undefined && Math.abs(v as number) <= MAX_VALUE)
const valueOf = (v: unknown): number | null => num(v) ?? null

// A list of named entries, 1 to MAX_ROWS, or null when it is not one.
function named(v: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_ROWS) return null
  return v.every(x => isObj(x) && str(x.name) !== null) ? (v as Record<string, unknown>[]) : null
}
const nameOf = (x: Record<string, unknown>) => cap(str(x.name) ?? '')
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

// One whole panel from its merged fields, or what is wrong with it in plain words.
function panelOf(o: Record<string, unknown>, id: string, was: Panel | undefined): Panel | string {
  const kind = PANEL_KINDS.find(k => k === o.kind)
  if (kind === undefined) return `kind must be one of ${PANEL_KINDS.join(', ')}`
  for (const k of ['title', 'stage'] as const) if (o[k] !== undefined && o[k] !== null && typeof o[k] !== 'string') return `${k} must be a string`
  if (o.better !== undefined && o.better !== null && o.better !== 'lower' && o.better !== 'higher') return 'better must be lower or higher'
  const p: Panel = { id, kind, title: cap(str(o.title) ?? id), stage: str(o.stage), better: o.better === 'lower' || o.better === 'higher' ? o.better : null }
  if (kind === 'counter') {
    if (!isValue(o.value) || !isValue(o.of)) return 'value and of must be numbers (null: not measured)'
    p.value = valueOf(o.value)
    p.of = valueOf(o.of)
    // The last other value it had. The same value sent again keeps it, so a repeat never hides the change.
    p.prev = was?.value != null && was.value !== p.value ? was.value : (was?.prev ?? null)
  } else if (kind === 'progress') {
    const list = named(o.parts)
    if (list === null) return `parts must be 1 to ${MAX_ROWS} entries with a name`
    if (!list.every(x => isValue(x.n) && isValue(x.m) && (num(x.n) ?? 0) >= 0 && (num(x.m) ?? 0) > 0)) return 'each part needs m above 0, and n from 0 (null: not measured)'
    p.parts = list.map((x): PanelPart => ({ name: nameOf(x), n: valueOf(x.n), m: num(x.m) ?? 0 }))
  } else if (kind === 'table') {
    const columns = Array.isArray(o.columns) ? o.columns.map(str).filter((c): c is string => c !== null) : []
    if (!Array.isArray(o.columns) || columns.length !== o.columns.length || columns.length === 0 || columns.length > MAX_COLUMNS) return `columns must be 1 to ${MAX_COLUMNS} names`
    if (columns.some((c, k) => columns.findIndex(d => same(c, d)) !== k)) return 'each column needs its own name'
    const list = named(o.rows)
    if (list === null) return `rows must be 1 to ${MAX_ROWS} entries with a name`
    if (!list.every(x => Array.isArray(x.values) && x.values.length <= columns.length && x.values.every(isValue))) return 'each row needs values: a number (null: not measured) for each column'
    p.columns = columns.map(cap)
    p.rows = list.map((x): PanelRow => ({ name: nameOf(x), values: columns.map((_, k) => valueOf((x.values as unknown[])[k])) }))
    // The Total row shows unless the sender turns it off: a sum of medians or rates means nothing.
    // total may also list the columns to sum: only those get a figure in the row.
    if (Array.isArray(o.total)) {
      const named = o.total.map(x => p.columns?.find(c => same(c, str(x) ?? '')))
      const bad = o.total.findIndex((_, k) => named[k] === undefined)
      if (o.total.length === 0 || bad !== -1) return `total names a column that is not one of the columns (${columns.join(', ')}): ${bad === -1 ? 'the list is empty' : String(o.total[bad])}`
      p.total = [...new Set(named as string[])]
    } else if (o.total !== undefined && o.total !== null && typeof o.total !== 'boolean') return 'total must be true, false or a list of column names'
    else if (o.total === false) p.total = false
    p.derived = null
    if (o.derived !== undefined && o.derived !== null) {
      const d: Record<string, unknown> = isObj(o.derived) ? o.derived : {}
      const from = p.columns.find(c => same(c, str(d.from) ?? ''))
      const to = p.columns.find(c => same(c, str(d.to) ?? ''))
      const name = str(d.name)
      if (name === null || (d.op !== 'difference' && d.op !== 'percent') || from === undefined || to === undefined || from === to)
        return 'derived needs name, op (difference or percent), and from and to: two of the columns'
      p.derived = { name: cap(name), op: d.op, from, to }
    }
  } else {
    const list = named(o.things)
    if (list === null) return `things must be 1 to ${MAX_ROWS} entries with a name`
    if (!list.every(x => x.state === undefined || x.state === null || PANEL_STATES.includes(x.state as PanelState))) return `each state must be one of ${PANEL_STATES.join(', ')} (null: not measured)`
    p.things = list.map((x): PanelThing => ({ name: nameOf(x), state: PANEL_STATES.find(s => s === x.state) ?? null }))
  }
  const size = bytesOf(p)
  return size > PANEL_BYTES ? `it is ${size} bytes; the cap is ${PANEL_BYTES}` : p
}

// The one merge, for both feeds: a sent entry replaces its fields of the panel with its id, {id, remove: true} drops
// it, and another kind starts the panel again. A bad or over-cap entry changes nothing and is named in errors.
export function mergePanels(old: Panel[], sent: unknown): { panels: Panel[]; errors: string[] } {
  if (!Array.isArray(sent)) return { panels: old, errors: ['panels must be a list'] }
  let panels = old
  const errors: string[] = []
  sent.forEach((raw, k) => {
    const id = isObj(raw) ? str(raw.id) : null
    if (!isObj(raw) || id === null) return void errors.push(`panels[${k}] needs id`)
    const was = panels.find(p => p.id === id)
    if (raw.remove === true) {
      panels = panels.filter(p => p !== was)
      return
    }
    const base = raw.kind === undefined || raw.kind === was?.kind ? was : undefined
    const got = panelOf({ ...base, ...raw }, id, base)
    if (typeof got === 'string') return void errors.push(`panels[${k}]: ${got}`)
    if (was === undefined && panels.length >= MAX_PANELS) return void errors.push(`at most ${MAX_PANELS} panels show; remove one first with {id, remove: true}`)
    panels = was === undefined ? [...panels, got] : panels.map(p => (p === was ? got : p))
  })
  return { panels, errors }
}

// ---- What the tab shows, worked out from the raw values ----

// Every raw value of a panel, null where it is not measured.
function valuesOf(p: Panel): unknown[] {
  if (p.kind === 'counter') return [p.value ?? null]
  if (p.kind === 'progress') return (p.parts ?? []).map(x => x.n)
  if (p.kind === 'table') return (p.rows ?? []).flatMap(r => r.values)
  return (p.things ?? []).map(x => x.state)
}
export function measured(p: Panel): { n: number; m: number } {
  const all = valuesOf(p)
  return { n: all.filter(v => v !== null).length, m: all.length }
}

// The panels that name a stage, each as one more gate of that stage: met once every value is measured. A panel whose
// stage is not in the list gives none.
export function panelGates(panels: readonly Panel[], phases: readonly string[]): Count[] {
  return panels.flatMap(p => {
    const phase = p.stage === null ? -1 : phases.findIndex(x => same(x, p.stage ?? ''))
    return phase < 0 ? [] : [{ label: p.title, when: `${clip(p.title, 40)} measured`, ...measured(p), phase, panel: p.id }]
  })
}

export const NO_VALUE = '–'
// A value, to two decimals at most; a change carries its sign.
export const figure = (v: number | null): string => (v === null ? NO_VALUE : (Math.round(v * 100) / 100 || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }))
export const change = (v: number | null): string => (v !== null && figure(v) !== '0' && v > 0 ? `+${figure(v)}` : figure(v))

// Good or bad by the panel's own word; null for no word, no value or no change.
export type Verdict = 'better' | 'worse' | null
export const verdictOf = (better: Panel['better'], v: number | null): Verdict =>
  better === null || v === null || v === 0 ? null : v > 0 === (better === 'higher') ? 'better' : 'worse'

export const counterChange = (p: Panel): number | null => (p.value == null || p.prev == null || p.value === p.prev ? null : p.value - p.prev)

// A share in whole percent; 100 only when it is all done.
export const percentOf = (n: number, m: number): number => Math.max(0, Math.min(100, Math.floor((n / m) * 100)))
export const progressTotal = (p: Panel): { n: number; m: number } => ({
  n: (p.parts ?? []).reduce((sum, x) => sum + (x.n ?? 0), 0),
  m: (p.parts ?? []).reduce((sum, x) => sum + x.m, 0),
})

function derivedOf(d: PanelDerived, columns: readonly string[], values: readonly (number | null)[]): number | null {
  const from = values[columns.indexOf(d.from)] ?? null
  const to = values[columns.indexOf(d.to)] ?? null
  if (from === null || to === null) return null
  if (d.op === 'difference') return to - from
  const v = from === 0 ? NaN : ((to - from) / Math.abs(from)) * 100
  return Number.isFinite(v) ? v : null
}

export type TableLine = { name: string; values: (number | null)[]; derived: number | null; blank?: boolean[] }
// The table's rows with their derived cell, then the total. A column's total adds its measured values; the derived
// total shows only when both of its columns are measured in full, so it never compares unlike sums.
export function tableLines(p: Panel): { rows: TableLine[]; total: TableLine | null } {
  const columns = p.columns ?? []
  const d = p.derived ?? null
  const raw = p.rows ?? []
  const line = (name: string, values: (number | null)[]): TableLine => ({ name, values, derived: d === null ? null : derivedOf(d, columns, values) })
  const sums = columns.map((_, k) => {
    const got = raw.map(r => r.values[k] ?? null).filter((v): v is number => v !== null)
    return got.length === 0 ? null : got.reduce((a, b) => a + b, 0)
  })
  const full = (c: string) => raw.every(r => (r.values[columns.indexOf(c)] ?? null) !== null)
  const only = Array.isArray(p.total) ? p.total : null
  const summed = (c: string) => only === null || only.includes(c)
  const total = line('Total', sums.map((v, k) => (summed(columns[k] ?? '') ? v : null)))
  const blank = columns.map(c => !summed(c))
  const shown = d !== null && full(d.from) && full(d.to) && summed(d.from) && summed(d.to)
  return { rows: raw.map(r => line(r.name, r.values)), total: p.total === false ? null : { ...total, derived: shown ? total.derived : null, ...(only === null ? {} : { blank }) } }
}

// How many things are in each state, the states with none left out: "2 up · 1 down".
export const boardTotal = (p: Panel): string =>
  PANEL_STATES.map(s => ({ s, k: (p.things ?? []).filter(x => x.state === s).length }))
    .filter(x => x.k > 0)
    .map(x => `${x.k} ${x.s}`)
    .join(' · ')

// ---- The words of a widget, shared by the Dashboard tab and the goal row, so both show the same figures ----

// A counter's figure ("4 of 9") and, when it moved, its change ("+3 from 1, better").
export function counterWords(p: Panel): { value: string; change: string | null; verdict: Verdict } {
  const moved = counterChange(p)
  const verdict = verdictOf(p.better, moved)
  return {
    value: `${figure(p.value ?? null)}${p.of != null ? ` of ${figure(p.of)}` : ''}`,
    change: moved === null ? null : `${change(moved)} from ${figure(p.prev ?? null)}${verdict === null ? '' : `, ${verdict}`}`,
    verdict,
  }
}

// A progress widget's lines: each part, then the total when there is more than one part ("3 of 4 · 75%").
export type ProgressLine = { name: string; text: string; n: number; m: number; isTotal: boolean }
export function progressWords(p: Panel): ProgressLine[] {
  const parts = p.parts ?? []
  const done = (n: number | null, m: number) => (n === null ? `${NO_VALUE} of ${figure(m)}` : `${figure(n)} of ${figure(m)} · ${percentOf(n, m)}%`)
  const total = progressTotal(p)
  return [
    ...parts.map(x => ({ name: x.name, text: done(x.n, x.m), n: x.n ?? 0, m: x.m, isTotal: false })),
    // One part is its own total.
    ...(parts.length > 1 ? [{ name: 'Total', text: done(total.n, total.m), n: total.n, m: total.m, isTotal: true }] : []),
  ]
}

// A status board's states: the word, and the icon and color both views draw beside it. A color never stands alone.
export const BOARD_LOOK = {
  up: { icon: 'passing', color: 'success', word: 'Up' },
  degraded: { icon: 'running', color: 'warning', word: 'Degraded' },
  down: { icon: 'failing', color: 'error', word: 'Down' },
} as const
export const NOT_MEASURED = { icon: 'none', color: undefined, word: 'Not measured' } as const
export const boardWords = (p: Panel) => (p.things ?? []).map(x => ({ name: x.name, ...(x.state === null ? NOT_MEASURED : BOARD_LOOK[x.state]) }))
