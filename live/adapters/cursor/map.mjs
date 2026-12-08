// Cursor hooks (.cursor/hooks.json or ~/.cursor/hooks.json). The session is the chat's conversation_id; the folder is
// the first workspace root. The older hooks name the tool by the event (shell, MCP, read, edit); the newer
// tool hooks give tool_name. A read file's content is never sent.
import { event, parsed } from '../map.mjs'

export const KINDS = {
  sessionStart: 'session.start',
  sessionEnd: 'session.end',
  beforeSubmitPrompt: 'prompt',
  preToolUse: 'tool.pre',
  beforeShellExecution: 'tool.pre',
  beforeMCPExecution: 'tool.pre',
  beforeReadFile: 'tool.pre',
  postToolUse: 'tool.post',
  afterShellExecution: 'tool.post',
  afterMCPExecution: 'tool.post',
  afterFileEdit: 'tool.post',
  postToolUseFailure: 'tool.fail',
  subagentStart: 'subagent.start',
  subagentStop: 'subagent.stop',
  stop: 'turn.end',
  preCompact: 'compact',
}

const TOOL = { beforeShellExecution: 'Shell', afterShellExecution: 'Shell', beforeReadFile: 'Read', afterFileEdit: 'Edit' }

function input(h, name) {
  if (h.tool_input !== undefined) return parsed(h.tool_input)
  if (typeof h.command === 'string') return { command: h.command }
  if (name === 'afterFileEdit') return { file_path: h.file_path, edits: h.edits }
  if (typeof h.file_path === 'string') return { file_path: h.file_path }
  return h.prompt
}

export function map(h, name = h?.hook_event_name) {
  return event(KINDS, name, {
    session: h.conversation_id ?? h.session_id,
    cwd: h.cwd || h.workspace_roots?.[0],
    transcript: h.transcript_path,
    tool: h.tool_name ?? TOOL[name],
    input: input(h, name),
    output: h.tool_output ?? h.output ?? h.error,
    ref: h.tool_use_id ?? h.subagent_id,
  })
}
