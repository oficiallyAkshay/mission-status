// A stand-in for an app's CLI in tests: it reads the prompt, fires the app's session hook as a real app would,
// then prints the answer it was given in FAKE_CLI_ANSWER.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

let prompt = ''
for await (const chunk of process.stdin) prompt += chunk
spawnSync(process.execPath, [fileURLToPath(new URL('./fake-hook.mjs', import.meta.url))], { stdio: 'inherit', env: process.env })
if (process.env.FAKE_CLI_SLEEP_MS) await new Promise(r => setTimeout(r, Number(process.env.FAKE_CLI_SLEEP_MS)))
process.stdout.write(process.env.FAKE_CLI_ANSWER ?? (prompt ? '{}' : ''))
