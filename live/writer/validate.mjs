// Checks a writer's output against the protocol before anything reaches the view (fixed rule 4: bad output keeps the
// last good view and is logged). Plain checks with node built-ins; the catalog's component schemas (live/catalog/)
// add their own checks through `componentCheck` when they exist.

import { ATOMS, BASIC, MOLECULES, ORGANISMS, PANE_STATUS } from '../protocol/catalog.ts'
import { OUTCOME_SHAPES, VERBS } from '../protocol/view.ts'

export const CATALOG = new Set([...BASIC, ...ATOMS, ...MOLECULES, ...ORGANISMS])
export const STATUSES = new Set(Object.values(PANE_STATUS))
const SHAPES = new Set(OUTCOME_SHAPES)
const VERB_SET = new Set(VERBS)
export const TEMPLATE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
const MAX_COMPONENTS = 60

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v, max = 500) => typeof v === 'string' && v.length > 0 && v.length <= max
const strOrNull = (v, max = 500) => v === null || v === undefined || (typeof v === 'string' && v.length <= max)

class Invalid extends Error {}
function need(cond, msg) { if (!cond) throw new Invalid(msg) }

function checkRow(r, where, depth = 0) {
  need(depth < 4, `${where}: rows nest too deep`)
  need(isObj(r) && isStr(r.id, 120) && isStr(r.label), `${where}: a row needs a string id and label`)
  need(STATUSES.has(r.status), `${where}: unknown status ${JSON.stringify(r.status)}`)
  need(r.since === null || r.since === undefined || Number.isFinite(r.since), `${where}: since must be a time or null`)
  need(strOrNull(r.note), `${where}: note must be a short string or null`)
  if (r.cells !== undefined) {
    need(isObj(r.cells), `${where}: cells must be an object`)
    for (const v of Object.values(r.cells)) need(v === null || typeof v === 'number' || (typeof v === 'string' && v.length <= 500), `${where}: a cell must be text, a number or null`)
  }
  for (const [i, c] of (r.children ?? []).entries()) checkRow(c, `${where}.children[${i}]`, depth + 1)
}

function checkOutcome(o, i) {
  const where = `outcomes[${i}]`
  need(isObj(o) && isStr(o.id, 120) && isStr(o.title), `${where}: an outcome needs a string id and title`)
  need(STATUSES.has(o.status), `${where}: unknown status ${JSON.stringify(o.status)}`)
  need(SHAPES.has(o.shape) || (isObj(o.shape) && TEMPLATE_NAME.test(o.shape.template ?? '')), `${where}: shape must be one of ${[...SHAPES].join(', ')} or { template }`)
  if (o.columns !== undefined) {
    need(Array.isArray(o.columns) && o.columns.length <= 20, `${where}: columns must be a list of at most 20`)
    const ids = new Set()
    for (const c of o.columns) {
      need(isObj(c) && isStr(c.id, 60) && isStr(c.label, 120), `${where}: a column needs an id and a label`)
      need(!ids.has(c.id), `${where}: column ${c.id} is listed twice`)
      ids.add(c.id)
    }
  }
  need(Array.isArray(o.rows) && o.rows.length <= 200, `${where}: rows must be a list of at most 200`)
  o.rows.forEach((r, j) => checkRow(r, `${where}.rows[${j}]`))
  need(strOrNull(o.source) && strOrNull(o.gate), `${where}: source and gate must be short strings or null`)
  need(Number.isFinite(o.openedAt) && Number.isFinite(o.updatedAt), `${where}: openedAt and updatedAt must be times`)
}

// A saved composition: every component is in the catalog, ids are unique, every child it names exists, the root
// exists and nothing loops. `componentCheck(component)` returns an error string or null (the catalog's schemas).
export function checkTemplate(t, componentCheck = () => null) {
  need(isObj(t) && TEMPLATE_NAME.test(t.name ?? ''), 'template: name must be lower-case words joined by hyphens')
  need(t.level === 'molecule' || t.level === 'organism', 'template: level must be molecule or organism')
  need(['decider', 'model', 'person'].includes(t.madeBy), 'template: madeBy must be decider, model or person')
  need(Number.isFinite(t.madeAt) && Number.isInteger(t.uses) && t.uses >= 0, 'template: madeAt and uses must be numbers')
  need(Array.isArray(t.components) && t.components.length > 0 && t.components.length <= MAX_COMPONENTS, `template: 1 to ${MAX_COMPONENTS} components`)
  const byId = new Map()
  for (const c of t.components) {
    need(isObj(c) && isStr(c.id, 60), 'template: every component needs a string id')
    need(!byId.has(c.id), `template: id ${c.id} is used twice`)
    need(CATALOG.has(c.component), `template: ${JSON.stringify(c.component)} is not in the catalog`)
    for (const v of Object.values(c)) {
      if (isObj(v) && 'path' in v) need(typeof v.path === 'string' && !v.path.startsWith('/'), `template: ${c.id} binds an absolute path; a template binds relative paths only`)
    }
    const err = componentCheck(c)
    need(!err, `template: ${c.id}: ${err}`)
    byId.set(c.id, c)
  }
  need(byId.has(t.rootId), `template: root ${t.rootId} is not one of its components`)
  const kids = c => {
    const s = c.children ?? (c.child ? [c.child] : [])
    return Array.isArray(s) ? s : isObj(s) ? [s.componentId] : []
  }
  for (const c of byId.values()) for (const k of kids(c)) need(byId.has(k), `template: ${c.id} names a missing child ${k}`)
  const seen = new Set()
  const walk = (id, path) => {
    need(!path.has(id), `template: ${id} contains itself`)
    seen.add(id)
    for (const k of kids(byId.get(id))) walk(k, new Set([...path, id]))
  }
  walk(t.rootId, new Set())
  need(seen.size === byId.size, 'template: a component is not reached from the root')
}

// Returns { ok: true, result } or { ok: false, error }. Never throws.
export function checkResult(result, expectedKind, { componentCheck } = {}) {
  try {
    need(isObj(result), 'the output is not a JSON object')
    need(result.kind === expectedKind, `kind must be ${expectedKind}`)
    if (result.kind === 'timeline') {
      need(Array.isArray(result.append), 'append must be a list')
      for (const [i, e] of result.append.entries()) {
        need(isObj(e) && isStr(e.id, 120) && isStr(e.title), `append[${i}]: an entry needs an id and a title`)
        need(VERB_SET.has(e.verb), `append[${i}]: unknown verb ${JSON.stringify(e.verb)}`)
        need(Number.isFinite(e.at) && strOrNull(e.tally) && Array.isArray(e.items), `append[${i}]: at, tally and items are required`)
      }
    } else if (result.kind === 'current') {
      need(Array.isArray(result.outcomes) && Array.isArray(result.closed), 'outcomes and closed must be lists')
      result.outcomes.forEach(checkOutcome)
      need(result.closed.every(id => isStr(id, 120)), 'closed must list outcome ids')
    } else if (result.kind === 'compose') {
      checkTemplate(result.template, componentCheck)
    } else if (result.kind === 'summary') {
      need(isStr(result.ref, 200) && isStr(result.text, 300), 'summary needs a ref and a text of at most 300 characters')
    } else {
      need(false, `unknown kind ${JSON.stringify(result.kind)}`)
    }
    return { ok: true, result }
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message }
    throw e
  }
}

// The outcomes in a current result whose template the store does not hold: each needs a compose run.
export function needsCompose(result, templates) {
  if (result.kind !== 'current') return []
  return result.outcomes.filter(o => isObj(o.shape) && !templates[o.shape.template])
}
