// The fixtures the plugin's test files share: the progress pane as the engine mounts it, and the update call.
import { UPDATE_TOOL } from '../hooks/model'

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
