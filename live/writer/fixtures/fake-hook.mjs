// A stand-in for a live-view hook in tests: it returns at once in a writer's run, and otherwise records that it fired.
import { appendFileSync } from 'node:fs'
import { isWriterRun } from '../guard.mjs'

if (!isWriterRun()) appendFileSync(process.env.MS_TEST_HOOK_LOG, 'fired\n')
