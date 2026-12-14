// Which files name what a change edits: a test importing `fields` from
// @yaks/fts checks `fields`, where a kernel test reaching the same module
// through the platform it composes merely loads it. The module graph ranks
// both alike; the names a file imports, followed through the modules
// re-exporting them and the declarations saying them, tell the first apart.
// A change's edits are named by the top-level declaration holding each edited
// line (`declared`).
import type { Info } from '@yaks/process/modules'
import { location } from './deps.ts'

// What opens a top-level declaration, and the name it gives.
let DECLARED =
  /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:let|const|var|function\*?|class|enum|type|interface)\s+([\w$]+)/
// A line going on with what an earlier line opened.
let GOING_ON = /^[)\]}]/

/// let src = ['import { x } from "./x.ts"', '', 'export let a = (', '  n: number,', '): number => {', '  return n', '}', 'let b = 2']
/// declared(src.join('\n')) -> [undefined, undefined, 'a', 'a', 'a', 'a', 'a', 'b']
/// declared('let c = [\n  1,\n]\nf(c)') -> ['c', 'c', 'c', undefined]
/** The top-level declaration each line of formatted source belongs to, by
 * the nearest line above it at no indentation that opens one; none for an
 * import or other top-level code. */
export let declared = (text: string): (string | undefined)[] => {
  let at: string | undefined
  return text.split('\n').map((l) => {
    if (l && !/^\s/.test(l) && !GOING_ON.test(l)) at = DECLARED.exec(l)?.[1]
    return at
  })
}

/** A pattern finding `word` said as a whole name, not as part of another
 * or as a property read off something else. */
let spoken = (word: string) =>
  new RegExp(`(?<![\\w$.])${word.replace(/[$.]/g, '\\$&')}(?![\\w$])`)

// A test declared at the top level, and its name as one plain literal.
let CASE = /^(?:Deno\.)?test\(\s*(?:'([^'\\]*)'|"([^"\\]*)"|`([^`\\$]*)`)\s*,/
// A line that is all comment.
let REMARK = /^\s*(?:\/\/|\/\*|\*)/

/// let text = "import { a } from './a.ts'\nlet h = () =>\n  a()\ntest('one', () => h())\ntest(\n  'two',\n  () => a(),\n)\n// a\ntest('three', () => 1)"
/// cases(text, ['a']) -> ['one', 'two']
/// cases(text, ['b']) -> undefined
/// cases("import { a } from './a.ts'\nawait a()\ntest('one', () => 1)", ['a']) -> undefined
/// cases("import { a } from './a.ts'\nfor (let n of [1]) test(`${n}`, () => a())", ['a']) -> undefined
/**
 * The tests of a module that say any of `words` (./names.ts `naming`), each
 * by its name: those calling edited code, directly or through the module's
 * own declarations that say it. Nothing to pick from (undefined) when a
 * statement that is neither a declaration nor a test says one, as setup the
 * module runs for every test does, when a test saying one has no plain name,
 * or when no test says one: then the whole module stands for the change.
 */
export let cases = (
  text: string,
  words: Iterable<string>,
): string[] | undefined => {
  let lines = text.split('\n')
  // Each top-level statement: its first line, and every line it holds.
  let units: string[][] = []
  for (let l of lines) {
    if (l && !/^\s/.test(l) && !GOING_ON.test(l)) units.push([l])
    else units.at(-1)?.push(l)
  }
  let said = new Set(words)
  let saying = (unit: string[]) =>
    [...said].some((w) =>
      unit.some((l) => !REMARK.test(l) && spoken(w).test(l))
    )
  // A declaration saying a word is a word too, until none is left to add.
  for (let grew = true; grew;) {
    grew = false
    for (let unit of units) {
      let name = DECLARED.exec(unit[0])?.[1]
      if (name && !said.has(name) && saying(unit)) {
        said.add(name)
        grew = true
      }
    }
  }
  let picked: string[] = []
  for (let unit of units) {
    if (/^(?:import|export)\b[^=]*\bfrom\b/.test(unit.join(' '))) continue
    if (DECLARED.test(unit[0]) || !saying(unit)) continue
    let named = CASE.exec(unit.join('\n'))
    if (!named) return
    picked.push(named[1] ?? named[2] ?? named[3])
  }
  return picked.length ? picked : undefined
}

/** What a module imports or re-exports from one specifier: each name by the
 * name it has there and the one it is given here, every name (`*`), or the
 * whole module under one name (`as`). */
export type Imported = {
  from: string
  names: [string, string][]
  all?: boolean
  as?: string
  exported?: boolean
}

let STATEMENT =
  /^(import|export)\s+(type\s+)?(?:\*\s+as\s+([\w$]+)|(\*)|\{([^}]*)\})\s*from\s*['"]([^'"]+)['"]/gm

// A module loaded once the stage is set: `let { a, b: c } = await
// import('./m.ts')`, or the whole of it under one name.
let LOADED =
  /(?:let|const|var)\s+(?:([\w$]+)|\{([^}]*)\})\s*=\s*await\s+import\(\s*['"]([^'"]+)['"]\s*,?\s*\)/gm

/// imported("import { a, b as c, type T } from './m.ts'") -> [{ from: './m.ts', names: [['a', 'a'], ['b', 'c']] }]
/// imported("import type { T } from './m.ts'") -> []
/// imported("import * as m from '@yaks/m'") -> [{ from: '@yaks/m', names: [], as: 'm' }]
/// imported("export * from './f.ts'\nexport { g as h } from './g.ts'") -> [{ from: './f.ts', names: [], all: true, exported: true }, { from: './g.ts', names: [['g', 'h']], exported: true }]
/// imported('import {\n  a,\n  b,\n} from "x"') -> [{ from: 'x', names: [['a', 'a'], ['b', 'b']] }]
/// imported("let { a, b: c } = await import('./m.ts')") -> [{ from: './m.ts', names: [['a', 'a'], ['b', 'c']] }]
/// imported('let m = await import(\n  "./m.ts",\n)') -> [{ from: './m.ts', names: [], as: 'm' }]
/** The values a module imports and re-exports by a specifier, but types,
 * and those it loads with `await import`, as a test that must set its stage
 * first does. */
export let imported = (text: string): Imported[] => [
  ...[...text.matchAll(STATEMENT)].flatMap(
    ([, verb, type, as, star, list, from]) => {
      if (type) return []
      let exported = verb == 'export' ? { exported: true } : {}
      if (as) return [{ from, names: [], as, ...exported }]
      if (star) return [{ from, names: [], all: true, ...exported }]
      let names = list.split(',').map((n) => n.trim())
        .filter((n) => n && !n.startsWith('type '))
        .map((n) => n.split(/\s+as\s+/) as [string, string])
        .map(([n, k]) => [n, k ?? n] as [string, string])
      return [{ from, names, ...exported }]
    },
  ),
  ...[...text.matchAll(LOADED)].map(([, as, list, from]) =>
    as ? { from, names: [], as } : {
      from,
      names: list.split(',').map((n) => n.trim()).filter(Boolean)
        .map((n) => n.split(/\s*:\s*/))
        .map(([n, k]) => [n, k ?? n] as [string, string]),
    }
  ),
]

/** How many public declarations can relay an edited name. Re-exports and
 * references inside private declarations keep the same distance. */
export const STEPS = 2

/**
 * Of `files`, how near each is to what a change `edited` (each module's
 * declarations, by checkout path, `*` for its top-level code): 0 for a file
 * importing an edited declaration by name, directly or from a module
 * re-exporting it, or reading it off the whole module (`m.fields`), and for
 * one directly importing a module whose top-level code is edited. A public
 * declaration that uses edited code adds a step, even inside the same
 * module, as does a re-export of a module with edited top-level code; and so on
 * to `steps`. A file naming none is left out. Each file is read for the root it stands for
 * (`root`, an example page's plan module), and modules as `info` resolved
 * them. Beside each distance (`near`), the `words` a file at distance 0 says
 * edited code by: what it imports it as, and its own declarations saying
 * those.
 */
export let naming = (
  info: Info,
  files: string[],
  edited: Record<string, string[]>,
  read: (path: string) => string | undefined,
  root: (file: string) => string = (f) => f,
  steps: number = STEPS,
): { near: Map<string, number>; words: Map<string, Set<string>> } => {
  let { url, rel } = location()
  // What each module's specifiers resolve to, and who imports each module.
  let resolved = new Map<string, Map<string, string>>()
  let importers = new Map<string, string[]>()
  for (let m of info.modules) {
    let to = new Map<string, string>()
    for (let d of m.dependencies ?? []) {
      let at = d.code?.specifier ?? d.type?.specifier
      if (!d.specifier || !at) continue
      to.set(d.specifier, at)
      ;(importers.get(at) ?? importers.set(at, []).get(at)!).push(m.specifier)
    }
    resolved.set(m.specifier, to)
  }
  let texts = new Map<string, string>()
  let text = (module: string) => {
    if (!texts.has(module)) texts.set(module, read(rel(module)) ?? '')
    return texts.get(module)!
  }
  let parsed = new Map<string, Imported[]>()
  let of = (module: string) => {
    if (!parsed.has(module)) parsed.set(module, imported(text(module)))
    return parsed.get(module)!
  }
  let exported = new Map<string, Set<string>>()
  let publicName = (module: string, name: string) => {
    if (!exported.has(module)) {
      let lines = text(module).split('\n').filter((l) =>
        l.startsWith('export ')
      )
      exported.set(
        module,
        new Set(lines.flatMap((l) => DECLARED.exec(l)?.[1] ?? [])),
      )
    }
    return exported.get(module)!.has(name)
  }
  // The declarations of a module whose lines say `word`.
  let owners = new Map<string, (string | undefined)[]>()
  let saying = (module: string, word: string) => {
    if (!owners.has(module)) owners.set(module, declared(text(module)))
    let of = owners.get(module)!, said = new Set<string>()
    let re = spoken(word)
    text(module).split('\n').forEach((l, i) => {
      if (of[i] && re.test(l)) said.add(of[i]!)
    })
    return said
  }
  let roots = new Map(files.map((f) => [url(root(f)), f]))
  let near = new Map<string, number>()
  let words = new Map<string, Set<string>>()
  let says = (f: string, word: string) =>
    (words.get(f) ?? words.set(f, new Set()).get(f)!).add(word)
  let seen = new Map<string, number>()
  // Revisit a declaration only when reached by a shorter path.
  let go = Object.entries(edited).flatMap(([m, names]) =>
    names.map((n) => ({ m: url(m), n, step: 0 }))
  )
  for (let at = 0; at < go.length; at++) {
    let { m, n, step } = go[at]
    if ((seen.get(`${m}#${n}`) ?? Infinity) <= step) continue
    seen.set(`${m}#${n}`, step)
    let mine = roots.get(m)
    if (mine != undefined && step == 0 && n != '*') says(mine, n)
    let next = (module: string, word: string) => {
      for (let d of saying(module, word)) {
        if (d == n && module == m) continue
        let distance = step + Number(publicName(module, d))
        if (distance <= steps) go.push({ m: module, n: d, step: distance })
      }
    }
    if (n != '*') next(m, n)
    for (let e of importers.get(m) ?? []) {
      for (let i of of(e)) {
        if (resolved.get(e)?.get(i.from) != m) continue
        // The module's own code runs for whatever loads it.
        if (n == '*') {
          if (i.exported && step < steps) go.push({ m: e, n, step: step + 1 })
          let f = roots.get(e)
          if (f != undefined) {
            near.set(f, Math.min(near.get(f) ?? Infinity, step))
          }
          continue
        }
        let as = i.names.filter(([from]) => from == n).map(([, as]) => as)
        if (i.exported) {
          if (i.all) as.push(n)
          for (let w of as) go.push({ m: e, n: w, step })
          continue
        }
        if (i.as && text(e).includes(`${i.as}.${n}`)) as.push(`${i.as}.${n}`)
        if (!as.length) continue
        let f = roots.get(e)
        if (f != undefined) {
          near.set(f, Math.min(near.get(f) ?? Infinity, step))
          if (step == 0) { for (let w of as) says(f, w) }
        }
        for (let w of as) next(e, w)
      }
    }
  }
  return { near, words }
}
