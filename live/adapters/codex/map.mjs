// Codex hooks (hooks.json in ~/.codex or a trusted project's .codex). Its payload has Claude Code's field names.
import { event } from '../map.mjs'

export const KINDS = {
  SessionStart: 'session.start',
  SessionEnd: 'session.end',
  UserPromptSubmit: 'prompt',
  PreToolUse: 'tool.pre',
  PostToolUse: 'tool.post',
  Stop: 'turn.end',
  SubagentStart: 'subagent.start',
  SubagentStop: 'subagent.stop',
  PreCompact: 'compact',
  PermissionRequest: 'notify',
}

export function map(h, name = h?.hook_event_name) {
  return event(KINDS, name, {
    session: h.session_id,
    cwd: h.cwd,
    transcript: h.transcript_path,
    tool: h.tool_name,
    input: h.tool_input ?? h.prompt,
    output: h.tool_response,
    ref: h.tool_use_id ?? h.agent_id,
  })
}
