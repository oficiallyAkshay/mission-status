// Made-up data for the gallery: one A2UI surface per catalog component, with times relative to `now`. Some props are
// literals and some are bound to the data model, as a writer's components are. Nothing here is a real session.

const min = 60_000

export function fixtures(now) {
  const ago = m => now - m * min
  const ciJobs = {
    title: 'Every CI job runs under 5 minutes', status: 'running', gate: 'all jobs under 5 minutes', source: 'CI history, read on every merge',
    columns: [{ id: 'job', label: 'Job' }, { id: 'p50', label: 'p50' }, { id: 'runs', label: 'Runs' }],
    rows: [
      { id: 'lint', label: 'lint', status: 'done', since: null, note: null, cells: { job: 'lint', p50: '1m 4s', runs: 40 } },
      { id: 'unit', label: 'unit', status: 'running', since: ago(3), note: null, cells: { job: 'unit', p50: '4m 10s', runs: 40 } },
      { id: 'e2e', label: 'e2e', status: 'failed', since: null, note: 'timed out', cells: { job: 'e2e', p50: '7m 30s', runs: 38 } },
    ],
  }
  const row = (id, label, status, extra = {}) => ({ id, label, status, since: status === 'running' ? ago(2) : null, note: null, ...extra })
  const one = (component, props = {}, data) => ({ components: [{ ...props, id: 'root', component }], data })

  return {
    // Atoms.
    StatusIcon: { components: [
      { id: 'root', component: 'Row', children: ['open', 'running', 'done', 'failed', 'needs'] },
      { id: 'open', component: 'StatusIcon', status: 'open' },
      { id: 'running', component: 'StatusIcon', status: 'running' },
      { id: 'done', component: 'StatusIcon', status: 'done' },
      { id: 'failed', component: 'StatusIcon', status: 'failed' },
      { id: 'needs', component: 'StatusIcon', status: 'needs-you' },
    ] },
    Timer: { components: [
      { id: 'root', component: 'Row', children: ['ticking', 'fixed'] },
      { id: 'ticking', component: 'Timer', since: ago(4) },
      { id: 'fixed', component: 'Timer', since: ago(70), until: ago(8) },
    ] },
    Count: one('Count', { n: 9, m: 14, unit: 'files' }),
    Sparkline: one('Sparkline', { series: { path: '/watch/series' }, label: 'p95 ms' }, { watch: { series: [310, 280, 295, 240, 260, 210, 190, 205, 170, 150] } }),
    Chip: { components: [
      { id: 'root', component: 'Row', children: ['a', 'b', 'c', 'd', 'e'] },
      { id: 'a', component: 'Chip', text: 'draft', tone: 'neutral' },
      { id: 'b', component: 'Chip', text: 'open', tone: 'accent' },
      { id: 'c', component: 'Chip', text: 'merged', tone: 'good' },
      { id: 'd', component: 'Chip', text: 'needs you', tone: 'warn' },
      { id: 'e', component: 'Chip', text: 'closed', tone: 'bad' },
    ] },
    // Molecules.
    ChecklistItem: one('ChecklistItem', row('docs', 'AGENTS.md states only true lines', 'running', { n: 3, m: 5, children: [row('a', 'Rules section checked', 'done'), row('b', 'Commands section checked', 'running')] })),
    HypothesisRow: { components: [
      { id: 'root', component: 'List', children: ['h1', 'h2'] },
      { id: 'h1', component: 'HypothesisRow', ...row('h1', 'The cache key misses the lockfile', 'done', { note: 'two runs with a changed lockfile hit the cache' }) },
      { id: 'h2', component: 'HypothesisRow', ...row('h2', 'The runner image changed', 'ruled-out', { note: 'same image digest on both runs' }) },
    ] },
    DecisionRow: { components: [
      { id: 'root', component: 'List', children: ['d1', 'd2'] },
      { id: 'd1', component: 'DecisionRow', ...row('d1', 'Bundle A2UI into the page?', 'done', { note: 'No: the page draws with no packages' }) },
      { id: 'd2', component: 'DecisionRow', ...row('d2', 'Which brand colour for the chart?', 'needs-you', { note: 'waits for the owner' }) },
    ] },
    CheckRow: { components: [
      { id: 'root', component: 'List', children: ['c1', 'c2', 'c3'] },
      { id: 'c1', component: 'CheckRow', ...row('c1', 'gate', 'done', { note: '2m 41s' }) },
      { id: 'c2', component: 'CheckRow', ...row('c2', 'unit tests', 'running', { n: 112, m: 160 }) },
      { id: 'c3', component: 'CheckRow', ...row('c3', 'shellcheck', 'failed', { note: 'SC2086 at install/run.sh line 12' }) },
    ] },
    TimelineEntry: { components: [
      { id: 'root', component: 'List', children: ['t1', 't2'] },
      { id: 't1', component: 'TimelineEntry', verb: 'Investigate', title: 'Why the e2e job times out', at: ago(25), tally: '9 reads', items: [{ text: 'Read the last 20 runs' }, { text: 'Found two slow steps', items: [{ text: 'browser install' }, { text: 'seed data' }] }] },
      { id: 't2', component: 'TimelineEntry', verb: 'Fix', title: 'Cache the browser install', at: ago(6), tally: null, items: [] },
    ] },
    // Organisms.
    StageCard: { components: [
      { id: 'root', component: 'StageCard', title: 'Release notes are ready', status: 'running', gate: 'every merged change has one line', children: ['items'] },
      { id: 'items', component: 'Checklist', rows: [row('r1', 'Collect merged changes', 'done'), row('r2', 'Write one line each', 'running', { n: 6, m: 11 })] },
    ] },
    LiveTable: one('LiveTable', { columns: { path: '/o/columns' }, rows: { path: '/o/rows' } }, { o: ciJobs }),
    CellGrid: one('CellGrid', {
      columns: [{ id: 'lint', label: 'lint' }, { id: 'unit', label: 'unit' }, { id: 'release', label: 'release' }],
      rows: [
        row('a', 'ensemble', 'done', { cells: { lint: 'done', unit: 'done', release: '0.4.1' } }),
        row('b', 'mission-status', 'running', { cells: { lint: 'done', unit: 'running', release: 'next' } }),
        row('c', 'readmerlin', 'failed', { cells: { lint: 'failed', unit: 'waiting', release: 'next' } }),
      ],
    }),
    ReviewWaves: one('ReviewWaves', { rows: [
      row('w1', 'Wave 1', 'done', { n: 4, m: 4, children: [row('f1', 'Escape every value through one helper', 'done'), row('f2', 'Drop the second copy of the row', 'done')] }),
      row('w2', 'Wave 2', 'running', { n: 1, m: 3, children: [row('f3', 'Timer stops when its view goes', 'running')] }),
    ] }),
    SeriesStepper: one('SeriesStepper', { rows: [
      row('s1', 'Carve', 'done'), row('s2', 'Assemble', 'done'), row('s3', 'Integrate', 'running'), row('s4', 'README', 'next'), row('s5', 'Release', 'open'),
    ] }),
    Chart: one('Chart', { title: 'Median job time', columns: [{ id: 'mins', label: 'minutes' }], rows: [
      row('lint', 'lint', 'done', { cells: { mins: 1.1 } }), row('unit', 'unit', 'running', { cells: { mins: 4.2 } }), row('e2e', 'e2e', 'failed', { cells: { mins: 7.5 } }),
    ] }),
    PRCard: one('PRCard', {
      ref: 'example/repo#412', title: 'Cache the browser install in the e2e job', state: 'open',
      summary: 'The e2e job installs the browser once per week instead of on every run.',
      checks: { done: 5, all: 7, failed: 0, runningSince: ago(2) }, added: 48, deleted: 12, files: 3,
      review: 'Waiting for a review', head: 'e2e-browser-cache', base: 'main', updatedAt: ago(1),
    }),
    Checklist: one('Checklist', { rows: [row('k1', 'Plan written', 'done'), row('k2', 'Tests fail first', 'done'), row('k3', 'Build the change', 'running', { n: 2, m: 3 }), row('k4', 'Open the pull request', 'next')] }),
    Hypotheses: one('Hypotheses', { rows: [
      row('h1', 'A slow DNS lookup', 'running', { note: 'timing each lookup' }), row('h2', 'A full disk on the runner', 'ruled-out', { note: '41 GB free' }), row('h3', 'A lock left by a killed job', 'open'),
    ] }),
    DecisionRows: one('DecisionRows', { rows: [
      row('q1', 'Keep the old pane installed?', 'done', { note: 'Yes, it opens on /mission-status' }), row('q2', 'Name for the new plugin?', 'needs-you', { note: 'a new name is the owner\'s call' }),
    ] }),
  }
}
