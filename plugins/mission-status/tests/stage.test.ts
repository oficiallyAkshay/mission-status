import { expect, test } from 'claude-code/testing'
import { applyUpdate, checkUpdate, normalize } from '../hooks/model'

// The old stage field is gone: a saved pane that still holds it opens unchanged, and an update that sends it is not refused.

test('a saved pane with the old stage key keeps its phases, symptom and causes', () => {
  const phases = ['Reproduce', 'Test causes', 'Confirm cause', 'Fix', 'Learn']
  const hypotheses = [
    { text: 'Clock stamp is fixed', state: 'confirmed' },
    { text: 'Timer never fires', state: 'ruled out' },
  ]
  const saved = { project: 'P', stage: 'cause', phases, phase: 2, symptom: 'Time is frozen.', hypotheses }
  const s = normalize(saved as any)
  expect(s?.phases).toEqual(phases)
  expect(s?.phase).toBe(2)
  expect(s?.symptom).toBe('Time is frozen.')
  expect(s?.hypotheses).toEqual(hypotheses)
  expect('stage' in (s ?? {})).toBe(false)
  // The next update keeps them too.
  const next = applyUpdate(s, { phase: 3 }, 1)
  expect(next.phases).toEqual(phases)
  expect(next.symptom).toBe('Time is frozen.')
  expect(next.hypotheses).toEqual(hypotheses)
})

test('an update that still sends the old stage key is not refused and gets the feature stages', () => {
  expect(checkUpdate({ project: 'P', phase: 0, stage: 'fix' }, null)).toEqual([])
  expect(applyUpdate(null, { project: 'P', phase: 0, stage: 'fix' }, 1).phases).toEqual(['Plan', 'Build', 'Test', 'Deploy', 'Learn'])
})
