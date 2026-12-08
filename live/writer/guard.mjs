// Fixed rule 5: a writer never triggers itself. Every writer process runs with MS_LIVE_WRITER=1 (runner.mjs sets
// it), and every hook, the shim and the adapter call isWriterRun() first and return at once when it is true.

import { WRITER_ENV } from '../protocol/writer.ts'

export { WRITER_ENV }

export function isWriterRun(env = process.env) {
  return env[WRITER_ENV] === '1'
}

// The environment for a writer's CLI run: the parent's environment with the guard set.
export function writerEnv(env = process.env) {
  return { ...env, [WRITER_ENV]: '1' }
}
