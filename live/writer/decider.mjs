// The Decider (live/protocol/writer.ts): pick-one questions (block kind, expand or fold, the next part for a slot).
// The default asks the app's own CLI model through runCli. A local setup outside the repository may pass another
// `run` that points at a faster decision model; the repository names none.

import { buildChoicePrompt } from './prompts.mjs'
import { parseJson, runCli } from './runner.mjs'

export function createDecider({ app = 'claude', run = runCli, cli = {} } = {}) {
  return {
    async choose(question, options, state) {
      if (!Array.isArray(options) || options.length === 0) return null
      if (options.length === 1) return { pick: options[0], confidence: 1 }
      const answer = await run(buildChoicePrompt(question, options, state), { app, ...cli })
      if (!answer.ok) return null
      const parsed = parseJson(answer.text)
      if (!parsed || !options.includes(parsed.pick)) return null
      const confidence = Number(parsed.confidence)
      return { pick: parsed.pick, confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0 }
    },
  }
}
