// Shared parts of the catalog's components: the node helper the page runtime draws (live/page/render.mjs), the
// status words, and a small schema builder. The repository adds no packages, so each component's schema is built
// here with node built-ins in the shape of a Zod object schema: one rule per prop, unknown props refused.

import { PANE_STATUS } from '../protocol/catalog.ts'

export const STATUSES = [...new Set(Object.values(PANE_STATUS))]
const STATUS_SET = new Set(STATUSES)

// ── Nodes ──

export const n = (tag, cls, children = [], attrs = {}) => ({ tag, attrs: { class: cls || null, ...attrs }, children: children.filter(c => c != null && c !== '') })
export const text = v => (v == null ? '' : String(v))
export const list = v => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : [])

export const statusWord = s => (STATUS_SET.has(s) ? s.replace('-', ' ') : 'open')

// A status reads by shape and by its word (aria-label and title), never by colour alone.
export function statusIcon(status) {
  const s = STATUS_SET.has(status) ? status : 'open'
  return n('span', `ms-status ms-status-${s}`, [], { role: 'img', 'aria-label': statusWord(s), title: statusWord(s) })
}

export function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

// A running timer ticks in the page from its start time (the shell updates every <time data-since> each second);
// one with an end time shows its fixed length.
export function timer(since, until) {
  if (typeof since !== 'number') return null
  if (typeof until === 'number') return n('span', 'ms-timer', [duration(until - since)])
  return n('time', 'ms-timer', [], { 'data-since': since })
}

export const count = (c, m, unit) => (typeof c === 'number' ? n('span', 'ms-count', [`${c}${typeof m === 'number' ? ` of ${m}` : ''}${unit ? ` ${unit}` : ''}`]) : null)

// ── Schemas ──
// A rule takes a value and returns null or what is wrong with it. A prop may always be an A2UI binding { path }.

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isBinding = v => isObj(v) && typeof v.path === 'string' && Object.keys(v).length === 1

export const z = {
  string: (max = 500) => v => (typeof v === 'string' && v.length <= max ? null : `must be text of at most ${max} characters`),
  number: () => v => (Number.isFinite(v) ? null : 'must be a number'),
  boolean: () => v => (typeof v === 'boolean' ? null : 'must be true or false'),
  status: () => v => (STATUS_SET.has(v) ? null : `must be one of ${STATUSES.join(', ')}`),
  enum: values => v => (values.includes(v) ? null : `must be one of ${values.join(', ')}`),
  nullable: rule => v => (v === null ? null : rule(v)),
  array: (rule, max = 200) => v => {
    if (!Array.isArray(v) || v.length > max) return `must be a list of at most ${max}`
    for (const [i, x] of v.entries()) {
      const err = rule(x)
      if (err) return `[${i}] ${err}`
    }
    return null
  },
  record: rule => v => {
    if (!isObj(v)) return 'must be an object'
    for (const [k, x] of Object.entries(v)) {
      const err = rule(x)
      if (err) return `.${k} ${err}`
    }
    return null
  },
  object: (shape, required = []) => v => {
    if (!isObj(v)) return 'must be an object'
    for (const k of required) if (!(k in v)) return `needs ${k}`
    for (const [k, x] of Object.entries(v)) {
      if (!shape[k]) return `has an unknown field ${k}`
      const err = shape[k](x)
      if (err) return `.${k} ${err}`
    }
    return null
  },
  lazy: get => v => get()(v),
}

const cell = v => (v === null || Number.isFinite(v) || (typeof v === 'string' && v.length <= 500) ? null : 'must be text, a number or null')

// One row of an outcome (OutcomeRow in live/protocol/view.ts).
export const ROW_SHAPE = {
  id: z.string(120), label: z.string(), status: z.status(), since: z.nullable(z.number()), note: z.nullable(z.string()),
  n: z.number(), m: z.number(), cells: z.record(cell), children: z.lazy(() => z.array(row)),
}
export const row = z.object(ROW_SHAPE, ['label', 'status'])
export const columns = z.array(z.object({ id: z.string(60), label: z.string(120) }, ['id', 'label']), 20)

// A component's schema: checks an A2UI component object, or a plain props object, and returns null or the first
// error. Its structural keys (id, component, children, child) belong to the runtime and are not props.
const STRUCTURE = new Set(['id', 'component', 'children', 'child'])
export function schema(shape) {
  return props => {
    if (!isObj(props)) return 'props must be an object'
    for (const [k, v] of Object.entries(props)) {
      if (STRUCTURE.has(k)) continue
      if (!shape[k]) return `unknown prop ${k}`
      if (isBinding(v)) continue
      const err = shape[k](v)
      if (err) return `${k} ${err}`
    }
    return null
  }
}
