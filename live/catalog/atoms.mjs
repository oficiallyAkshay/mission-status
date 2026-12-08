// Atoms: the smallest parts every other component is built from.

import { count, list, n, schema, statusIcon, text, timer, z } from './kit.mjs'

const TONES = ['neutral', 'accent', 'good', 'warn', 'bad']

// A trend as bars, scaled between the series' own lowest and highest value. Plain elements, no SVG: the shell
// builds nodes with createElement, which draws no SVG.
function sparkline(p) {
  const series = list(p.series).filter(Number.isFinite)
  const label = text(p.label) || 'trend'
  if (series.length === 0) return n('span', 'ms-sparkline ms-empty', ['no data'])
  const lo = Math.min(...series)
  const span = Math.max(...series) - lo || 1
  const bars = series.map(v => n('span', 'ms-bar', [], { style: `height:${Math.round(15 + (85 * (v - lo)) / span)}%` }))
  return n('span', 'ms-sparkline', bars, { role: 'img', 'aria-label': `${label}: last ${series.at(-1)}, lowest ${lo}, highest ${lo + span}` })
}

export const ATOM_ENTRIES = [
  {
    name: 'StatusIcon', purpose: 'One status word as a mark: pick it to show the state of one thing beside its name.',
    schema: schema({ status: z.status() }),
    draw: p => statusIcon(p.status),
  },
  {
    name: 'Timer', purpose: 'Time since a start, ticking in the page; with an end time it shows the fixed length.',
    schema: schema({ since: z.nullable(z.number()), until: z.nullable(z.number()) }),
    draw: p => timer(p.since, p.until) ?? n('span', 'ms-timer', ['not started']),
  },
  {
    name: 'Count', purpose: 'A count, "n of m" when a total is known: pick it for progress through a known list.',
    schema: schema({ n: z.number(), m: z.nullable(z.number()), unit: z.nullable(z.string(40)) }),
    draw: p => count(p.n, p.m, p.unit) ?? n('span', 'ms-count', ['no count']),
  },
  {
    name: 'Sparkline', purpose: 'A small trend of numbers over time: pick it for a watch or a metric that moves.',
    schema: schema({ series: z.array(z.number(), 120), label: z.nullable(z.string(120)) }),
    draw: sparkline,
  },
  {
    name: 'Chip', purpose: 'A short tag with a tone: a state word, a branch or a verb.',
    schema: schema({ text: z.string(80), tone: z.enum(TONES) }),
    draw: p => n('span', `ms-chip ms-chip-${TONES.includes(p.tone) ? p.tone : 'neutral'}`, [text(p.text)]),
  },
]
