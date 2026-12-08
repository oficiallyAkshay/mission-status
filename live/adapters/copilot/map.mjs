// Copilot CLI hooks (.github/hooks/*.json or ~/.copilot/hooks/). A camelCase event name gives a camelCase payload
// with no event name in it, so the hook command passes the name; a PascalCase name gives Claude Code's snake_case
// fields. Tool arguments may come as JSON text. Its tool calls carry no id.
import { event, parsed } from '../map.mjs'

export const KINDS = {
  sessionStart: 'session.start',
  sessionEnd: 'session.end',
  userPromptSubmitted: 'prompt',
  preToolUse: 'tool.pre',
  postToolUse: 'tool.post',
  postToolUseFailure: 'tool.fail',
  agentStop: 'turn.end',
  subagentStart: 'subagent.start',
  subagentStop: 'subagent.stop',
  preCompact: 'compact',
  notification: 'notify',
  permissionRequest: 'notify',
  SessionStart: 'session.start',
  SessionEnd: 'session.end',
  UserPromptSubmit: 'prompt',
  PreToolUse: 'tool.pre',
  PostToolUse: 'tool.post',
  PostToolUseFailure: 'tool.fail',
  Stop: 'turn.end',
  SubagentStart: 'subagent.start',
  SubagentStop: 'subagent.stop',
  PreCompact: 'compact',
  Notification: 'notify',
  PermissionRequest: 'notify',
}

export function map(h, name) {
  name = h?.hook_event_name ?? name
  return event(KINDS, name, {
    session: h.sessionId ?? h.session_id,
    cwd: h.cwd,
    transcript: h.transcriptPath ?? h.transcript_path,
    tool: h.toolName ?? h.tool_name,
    input: parsed(h.toolArgs ?? h.tool_input) ?? h.prompt ?? h.message,
    output: h.toolResult ?? h.tool_result ?? h.error,
    ref: h.agentId ?? h.agent_id,
  })
}
