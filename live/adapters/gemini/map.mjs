// Gemini CLI hooks (the `hooks` object of .gemini/settings.json or ~/.gemini/settings.json). A tool that fails still
// fires AfterTool, with the error in tool_response.error; that becomes tool.fail. Its tool calls carry no id.
import { event } from '../map.mjs'

export const KINDS = {
  SessionStart: 'session.start',
  SessionEnd: 'session.end',
  BeforeAgent: 'prompt',
  BeforeTool: 'tool.pre',
  AfterTool: 'tool.post',
  AfterAgent: 'turn.end',
  PreCompress: 'compact',
  Notification: 'notify',
}

// AfterTool with an error.
export const FAIL_KINDS = { AfterTool: 'tool.fail' }

export function map(h, name = h?.hook_event_name) {
  const error = h.tool_response?.error
  const kinds = name === 'AfterTool' && error ? FAIL_KINDS : KINDS
  return event(kinds, name, {
    session: h.session_id,
    cwd: h.cwd,
    transcript: h.transcript_path,
    tool: h.tool_name,
    input: h.tool_input ?? (name === 'Notification' ? h.message : h.prompt),
    output: error || h.tool_response,
  })
}
