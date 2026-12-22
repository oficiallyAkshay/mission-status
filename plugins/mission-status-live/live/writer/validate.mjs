// Checks a writer's output against the protocol before anything reaches the view (fixed rule 4: bad output keeps the
// last good view and is logged). Plain checks with node built-ins.

import { PANE_STATUS } from '../protocol/catalog.ts'
import { OUTCOME_SHAPES, VERBS } from '../protocol/view.ts'

export const STATUSES = new Set(Object.values(PANE_STATUS))
const SHAPES = new Set(OUTCOME_SHAPES)
const VERB_SET = new Set(VERBS)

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
  need(SHAPES.has(o.shape), `${where}: shape must be one of ${[...SHAPES].join(', ')}`)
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

// Returns { ok: true, result } or { ok: false, error }. Never throws.
export function checkResult(result, expectedKind) {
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
    } else {
      need(false, `unknown kind ${JSON.stringify(result.kind)}`)
    }
    return { ok: true, result }
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message }
    throw e
  }
}

