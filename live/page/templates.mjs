// The template store (TemplateStore in live/protocol/catalog.ts): one JSON file per saved composition in a folder
// under the service's state folder, the folder mode 0700 and each file 0600. A save the catalog check refuses
// writes nothing.

import { chmod, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkTemplate, TEMPLATE_NAME } from '../writer/validate.mjs'

export function createTemplateStore(dir, { componentCheck } = {}) {
  const file = name => join(dir, `${name}.json`)
  const ready = (async () => {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await chmod(dir, 0o700)
  })()

  async function get(name) {
    if (!TEMPLATE_NAME.test(name)) return null
    await ready
    try {
      const t = JSON.parse(await readFile(file(name), 'utf8'))
      checkTemplate(t, componentCheck)
      return t
    } catch {
      return null
    }
  }

  return {
    // The most used first, as the writer prompt lists them.
    async list() {
      await ready
      const names = (await readdir(dir)).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5))
      const all = (await Promise.all(names.map(get))).filter(Boolean)
      return all.sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name))
    },
    get,
    async save(t) {
      try {
        checkTemplate(t, componentCheck)
      } catch (e) {
        return { ok: false, error: e.message }
      }
      await ready
      const tmp = `${file(t.name)}.${process.pid}.tmp`
      await writeFile(tmp, JSON.stringify(t, null, 2), { mode: 0o600 })
      await rename(tmp, file(t.name))
      return { ok: true }
    },
  }
}
