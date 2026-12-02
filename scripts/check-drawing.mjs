// Finds two mistakes in the pane's code: a parameter or local named `h`, which hides the JSX factory, and a code
// comment between layout tags, which draws as text. Usage: node scripts/check-drawing.mjs <folder of .ts and .tsx files>
// It reads tokens, not types, so that it needs no package: every bare `h` fails, except a property name and a direct
// call h(...). A file it cannot read to the end fails too.
// Known misses: an escaped spelling of the name (h), a second declarator with a type in a block that is only
// called (let a = 1, h: F = f), and a layout comment right after a colon (note:// text), as a web address has one.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

// Words after which a value starts, so a `<` opens layout and a `/` opens a pattern.
const BEFORE_VALUE = new Set('return case default typeof void delete in of instanceof new throw else do await yield extends as'.split(' '))

function scan(file, src, report) {
  let i = 0
  const tsx = file.endsWith('.tsx')
  const at = p => `${file}:${src.slice(0, p).split('\n').length}`
  const fail = what => { throw new Error(`${at(Math.min(i, src.length - 1))}: cannot read this file: ${what}`) }
  const past = end => {
    const p = src.indexOf(end, i)
    if (p < 0) fail(`no ${end}`)
    i = p + end.length
  }
  // Moves past one space or comment; false when there is none.
  const blank = () => {
    if (/\s/.test(src[i] ?? '')) i++
    else if (src.startsWith('//', i)) { const p = src.indexOf('\n', i); i = p < 0 ? src.length : p }
    else if (src.startsWith('/*', i)) { i += 2; past('*/') }
    else return false
    return true
  }
  const take = re => {
    re.lastIndex = i
    const m = re.exec(src)
    if (m) i = re.lastIndex
    return m?.[0]
  }

  function template() {
    i++
    while (src[i] !== '`') {
      if (i >= src.length) fail('no closing `')
      if (src[i] === '\\') i += 2
      else if (src.startsWith('${', i)) { i += 2; code('{') } else i++
    }
    i++
  }

  function nameIsH(open, prev, start) {
    if (prev === '.') return
    const next = /^\s*(\?:|:|\()?/.exec(src.slice(i))[1]
    if (next === '(' && prev !== 'function') return
    if (open === '{' && (next === ':' || next === '?:') && !['const', 'let', 'var'].includes(prev)) return
    report(`${at(start)}: the name h hides the JSX factory: rename it`)
  }

  // Code up to the bracket that closes `open`, or the end of the file. `value` is true after a complete value.
  function code(open) {
    const close = { '{': '}', '(': ')', '[': ']' }[open]
    let prev = '', value = false
    for (;;) {
      if (i >= src.length) { if (open) fail(`no closing ${close}`); return }
      if (blank()) continue
      const c = src[i], start = i
      const word = take(/[\p{L}_$][\p{L}\p{N}_$]*/uy)
      if (word) {
        if (word === 'h') nameIsH(open, prev, start)
        value = prev === '.' || !BEFORE_VALUE.has(word)
        prev = word
      } else if (take(/\d[\w.]*/y)) { value = true; prev = '0' }
      else if (c === '"' || c === "'") {
        if (!take(/(["'])(?:\\[\s\S]|(?!\1)[^\\\n])*\1/y)) fail('an open string')
        value = true; prev = c
      } else if (c === '`') { template(); value = true; prev = c }
      else if (c === '/' && !value) {
        if (!take(/\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/\w*/y)) fail('an open pattern')
        value = true; prev = c
      } else if (c === '<' && tsx && !value && /^<(?:>|[A-Za-z_$][\w.$:-]*(?!\s*,|\s+extends\b)[\s/>])/.test(src.slice(i))) {
        layout(); value = true; prev = '>'
      } else if ('{(['.includes(c)) {
        i++
        code(c)
        value = c !== '{' && !(c === '(' && ['if', 'while', 'for'].includes(prev))
        prev = c
      } else if ('})]'.includes(c)) {
        if (c !== close) fail(`a ${c} with no opening`)
        i++
        return
      } else {
        const op = take(/\.\.\.|\+\+|--|[\s\S]/y)
        const keeps = op === '++' || op === '--' || (op === '!' && value && src[i] !== '=')
        if (!keeps) value = false
        prev = op
      }
    }
  }

  // One layout element, from its `<` to the end of its closing tag.
  function layout() {
    i++
    const name = take(/[A-Za-z_$][\w.$:-]*/y) ?? ''
    for (;;) {
      if (blank()) continue
      if (src.startsWith('/>', i)) { i += 2; return }
      const c = src[i]
      if (c === '>') { i++; break }
      if (c === '{') { i++; code('{') }
      else if (c === '"' || c === "'") { i++; past(c) }
      else if (c === '<') layout()
      else if (!take(/[\w$:-]+|=/y)) fail(`the tag ${name}`)
    }
    for (;;) {
      const start = i
      const text = take(/[^<{]+/y) ?? ''
      const comment = /\/\*|\*\/|(?<!:)\/\//.exec(text)
      if (comment) report(`${at(start + comment.index)}: this comment draws as text in the pane: put it in {/* */}`)
      if (i >= src.length) fail(`no closing tag for ${name}`)
      if (src[i] === '{') { i++; code('{') }
      else if (src.startsWith('</', i)) {
        i += 2
        const end = take(/\s*[\w.$:-]*\s*>/y)
        if (end?.slice(0, -1).trim() !== name) fail(`a closing tag that is not ${name}`)
        return
      } else layout()
    }
  }

  code('')
}

const folder = process.argv[2]
const files = readdirSync(folder, { recursive: true }).map(String).filter(f => /\.tsx?$/.test(f)).sort()
const faults = []
for (const f of files) {
  try { scan(path.join(folder, f), readFileSync(path.join(folder, f), 'utf8'), x => faults.push(x)) }
  catch (e) { faults.push(e.message) }
}
if (files.length === 0) faults.push(`${folder}: no .ts or .tsx file to read`)
for (const x of faults) console.log(x)
console.log(`${files.length} files read, ${faults.length} faults`)
process.exit(faults.length === 0 ? 0 : 1)
