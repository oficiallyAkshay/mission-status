// The fixtures the plugin's test files share: the progress pane as the engine mounts it, and the update call.
import { UPDATE_TOOL } from '../hooks/model'
import { CLOCK_MS, TICK_MS } from '../hooks/store'

// The progress pane, docked, with its body size in text columns and rows.
export const pane = (bodyColumns = 50, bodyRows = 40) =>
  ({
    plugin: 'mission-status',
    component: 'Pane',
    requestId: 'progress',
    props: { title: 'Progress', isFocused: false, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows }, view: {} },
  }) as const
export const PANE = pane()

// The agent's update call, with the fields a test block sends every time.
export const sendWith =
  (base: Record<string, unknown> = {}) =>
  ($: any, args: Record<string, unknown> = {}) =>
    $.tool.call({ tool: UPDATE_TOOL, ...base, ...args } as never)
export const send = sendWith()

// A long wait on a mocked clock. Call stillClocks(on) first, before the mock clock: the pane's own 1 s redraw clock
// and 5 s tick then do nothing, so the clock jumps minutes at once and does not run one tick per simulated second.
export const stillClocks = (on: any) => on('clock.every', { ms: [CLOCK_MS, TICK_MS] }, () => ({ deny: 'off in this test' }))
export const wait = async (clock: { now: () => number | Promise<number>; set: (ms: number) => unknown; advance: (ms: number) => Promise<void> }, ms: number) => {
  await clock.set((await clock.now()) + ms - 1000)
  await clock.advance(1000)
}
