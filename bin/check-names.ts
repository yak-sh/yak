// Which modules a change to declared types can fail: those naming a declaration
// whose type moved, and those naming one whose signature says it, however far.
// An importer of a module that names none of them sees the types it saw.
//
// What importers see of a declaration is its text without the bodies and
// initializers whose types are written beside them.
import ts from 'typescript'
import type { Info } from '@yaks/process/modules'

// One name brought from another module: `there` in it (`*` for all of it),
// `here` in this one.
type Import = { from: string; there: string; here: string }
// One name passed on from another module, `as` what (none for `export *`).
type Passed = { from: string; there: string; as?: string }

// A top-level statement: the names it declares, those it exports them by, what
// importers see of it, what that says, and what the whole of it says.
type Unit = {
  names: string[]
  exports: string[]
  surface: string
  seen: Set<string>
  says: Set<string>
  ambient?: boolean
}

type Module = {
  imports: Import[]
  passed: Passed[]
  listed: { local: string; as: string }[]
  units: Unit[]
}

// What of a node no importer sees.
let hidden = (n: ts.Node): ts.Node | undefined => {
  if (
    ts.isFunctionLike(n) && 'body' in n &&
    (n.type || ts.isConstructorDeclaration(n) || ts.isSetAccessor(n))
  ) return n.body as ts.Node | undefined
  if (
    (ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n)) && n.type
  ) return n.initializer
}

// Whether an identifier only names a member.
let member = (n: ts.Identifier) => {
  let p = n.parent
  return (ts.isPropertySignature(p) || ts.isPropertyAssignment(p) ||
    ts.isMethodSignature(p) || ts.isMethodDeclaration(p) ||
    ts.isPropertyDeclaration(p)) && p.name === n
}

// The module a node asks for where it stands: `import('…')`, as a call or as
// a type.
let asked = (n: ts.Node): [string, string] | undefined => {
  if (ts.isImportTypeNode(n)) {
    let at = n.argument
    if (!ts.isLiteralTypeNode(at) || !ts.isStringLiteral(at.literal)) return
    let q = n.qualifier
    while (q && ts.isQualifiedName(q)) q = q.left
    return [at.literal.text, q?.text ?? '*']
  }
  if (
    ts.isCallExpression(n) &&
    n.expression.kind == ts.SyntaxKind.ImportKeyword &&
    n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])
  ) return [n.arguments[0].text, '*']
}

// What a node says: each name (`a`), each member read off one (`a.b`), one
// used as more than that (`*a`), and each name asked of a module (`./m.ts#a`).
let said = (node: ts.Node, whole: boolean, out = new Set<string>()) => {
  let from = asked(node)
  if (from) out.add(`${from[0]}#${from[1]}`)
  if (ts.isIdentifier(node) && !member(node)) {
    let p = node.parent
    let base = ts.isPropertyAccessExpression(p)
      ? p.expression === node
      : ts.isQualifiedName(p) && p.left === node
    let of = ts.isPropertyAccessExpression(p) && p.name === node
      ? p.expression
      : ts.isQualifiedName(p) && p.right === node
      ? p.left
      : undefined
    if (of) {
      if (ts.isIdentifier(of)) out.add(`${of.text}.${node.text}`)
    } else {
      out.add(node.text)
      if (!base) out.add(`*${node.text}`)
    }
  }
  let skip = whole ? undefined : hidden(node)
  ts.forEachChild(node, (child) => {
    if (child !== skip) said(child, whole, out)
  })
  return out
}

let surface = (node: ts.Node) => {
  let file = node.getSourceFile()
  let cut: ts.Node[] = []
  let find = (n: ts.Node) => {
    let skip = hidden(n)
    if (skip) cut.push(skip)
    ts.forEachChild(n, (child) => {
      if (child !== skip) find(child)
    })
  }
  find(node)
  let at = node.getStart(file), text = ''
  for (let c of cut) {
    text += file.text.slice(at, c.getStart(file))
    at = c.getEnd()
  }
  return text + file.text.slice(at, node.getEnd())
}

let bound = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((e) => ts.isBindingElement(e) ? bound(e.name) : [])

let unit = (
  node: ts.Node,
  names: string[],
  exports: string[],
  ambient?: boolean,
): Unit => ({
  names,
  exports,
  surface: surface(node),
  seen: said(node, false),
  says: said(node, true),
  ambient,
})

let parse = (path: string, text: string) =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)

let read = (file: ts.SourceFile): Module => {
  let m: Module = { imports: [], passed: [], listed: [], units: [] }
  for (let s of file.statements) {
    let flags = ts.canHaveModifiers(s)
      ? ts.getModifiers(s)?.map((x) => x.kind) ?? []
      : []
    let out = flags.includes(ts.SyntaxKind.ExportKeyword)
    let standard = flags.includes(ts.SyntaxKind.DefaultKeyword)
    if (ts.isImportDeclaration(s)) {
      let from = (s.moduleSpecifier as ts.StringLiteral).text
      let clause = s.importClause
      if (clause?.name) {
        m.imports.push({ from, there: 'default', here: clause.name.text })
      }
      let named = clause?.namedBindings
      if (named && ts.isNamespaceImport(named)) {
        m.imports.push({ from, there: '*', here: named.name.text })
      } else {
        for (let e of named?.elements ?? []) {
          let there = (e.propertyName ?? e.name).text
          m.imports.push({ from, there, here: e.name.text })
        }
      }
    } else if (ts.isExportDeclaration(s)) {
      let from = (s.moduleSpecifier as ts.StringLiteral | undefined)?.text
      let clause = s.exportClause
      if (!clause) m.passed.push({ from: from!, there: '*' })
      else if (ts.isNamespaceExport(clause)) {
        m.passed.push({ from: from!, there: '*', as: clause.name.text })
      } else {
        for (let e of clause.elements) {
          let there = (e.propertyName ?? e.name).text
          if (from) m.passed.push({ from, there, as: e.name.text })
          else m.listed.push({ local: there, as: e.name.text })
        }
      }
    } else if (ts.isExportAssignment(s)) {
      m.units.push(unit(s, [], ['default']))
    } else if (ts.isVariableStatement(s)) {
      for (let d of s.declarationList.declarations) {
        let names = bound(d.name)
        m.units.push(unit(d, names, out ? names : []))
      }
    } else if (ts.isModuleDeclaration(s)) {
      let ambient = ts.isStringLiteral(s.name) || s.name.text == 'global'
      let names = ambient ? [] : [s.name.text]
      m.units.push(unit(s, names, out ? names : [], ambient))
    } else {
      let name = (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) ||
          ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) ||
          ts.isEnumDeclaration(s))
        ? s.name?.text
        : undefined
      m.units.push(
        unit(
          s,
          name ? [name] : [],
          !out ? [] : standard ? ['default'] : name ? [name] : [],
        ),
      )
    }
  }
  return m
}

// Each name a module declares or passes on, by what importers see of it, and
// apart from them what no name stands for.
let shape = (m: Module) => {
  let names = new Map<string, string[]>()
  let add = (name: string, text: string) =>
    (names.get(name) ?? names.set(name, []).get(name)!).push(text)
  let unnamed: string[] = []
  for (let u of m.units) {
    if (u.ambient) unnamed.push(u.surface)
    let text = `${u.exports.join()} ${u.surface}`
    for (let name of new Set([...u.names, ...u.exports])) add(name, text)
  }
  for (let p of m.passed) {
    if (p.as) add(p.as, `${p.from} ${p.there}`)
    else unnamed.push(p.from)
  }
  for (let { local, as } of m.listed) add(as, `local ${local}`)
  return { names, unnamed: JSON.stringify(unnamed.sort()) }
}

/**
 * The names a module's edit retypes: each declaration or export whose surface
 * differs, or says a name now brought from elsewhere. Undefined where no name
 * says what moved: a script, a declaration file, a change to `export *` or to
 * a global, or a module it now runs that it did not.
 *
 * ```ts
 * import { retyped } from './check-names.ts'
 * import { equal } from '@yaks/testing'
 *
 * let was = 'export type A = { n: number }\nexport let f = (): number => 1'
 * equal(retyped('m.ts', was, was.replace('=> 1', '=> 2')), [])
 * equal(retyped('m.ts', was, was.replace('n: number', 'n: string')), ['A'])
 * ```
 */
export let retyped = (
  path: string,
  was: string,
  now: string,
): string[] | undefined => {
  if (!/\.[mc]?tsx?$/.test(path) || /\.d\.[mc]?ts$/.test(path)) return
  let file = parse(path, now)
  if (!ts.isExternalModule(file)) return
  let a = read(parse(path, was)), b = read(file)
  let before = shape(a), after = shape(b)
  if (was && before.unnamed != after.unnamed) return
  let moved = new Set(
    [...new Set([...before.names.keys(), ...after.names.keys()])].filter(
      (n) =>
        JSON.stringify(before.names.get(n)) !=
          JSON.stringify(after.names.get(n)),
    ),
  )
  let held = new Set(a.imports.map((i) => JSON.stringify(i)))
  let has = new Set(b.imports.map((i) => JSON.stringify(i)))
  let rebound = [
    ...a.imports.filter((i) => !has.has(JSON.stringify(i))),
    ...b.imports.filter((i) => !held.has(JSON.stringify(i))),
  ]
  // One passed on by name alone is said by no statement.
  for (let { local, as } of b.listed) {
    if (rebound.some((i) => i.here == local)) moved.add(as)
  }
  for (let u of b.units) {
    if (!rebound.some((i) => u.seen.has(i.here))) continue
    for (let name of [...u.names, ...u.exports]) moved.add(name)
  }
  return [...moved]
}

// What a module makes of the retyped names it takes (`tainted`, as `said`
// writes them): whether any of it says one, and what it exports that does.
let follow = (m: Module, tainted: Set<string>) => {
  let says = (seen: Set<string>) => [...tainted].some((w) => seen.has(w))
  let touched = m.units.some((u) => says(u.says))
  let exports = new Set<string>()
  let global = false
  for (let grew = true; grew;) {
    let size = tainted.size + exports.size
    for (let u of m.units) {
      if (!says(u.seen)) continue
      global ||= !!u.ambient
      for (let name of u.names) tainted.add(name).add(`*${name}`)
      for (let name of u.exports) exports.add(name)
    }
    for (let { local, as } of m.listed) {
      // A namespace is passed on whole, as `*a`.
      if (tainted.has(local) || tainted.has(`*${local}`)) exports.add(as)
    }
    grew = tainted.size + exports.size > size
  }
  return { touched, exports, global }
}

// Each module one runs: those it imports or passes on for more than types, and
// those it asks for with `import()`.
let runs = (file: ts.SourceFile) => {
  let out = new Set<string>()
  let visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly) {
      out.add((n.moduleSpecifier as ts.StringLiteral).text)
    } else if (
      ts.isExportDeclaration(n) && !n.isTypeOnly && n.moduleSpecifier
    ) out.add((n.moduleSpecifier as ts.StringLiteral).text)
    else if (ts.isCallExpression(n)) {
      let from = asked(n)
      if (from) out.add(from[0])
    }
    ts.forEachChild(n, visit)
  }
  visit(file)
  return out
}

/** Whether a module's edit has it run a module it did not, which a host loading
 * it may be unable to load.
 *
 * ```ts
 * import { adds } from './check-names.ts'
 * import { equal } from '@yaks/testing'
 *
 * let was = "import type { A } from './a.ts'"
 * equal(adds('m.ts', was, was + "\nimport type { B } from './b.ts'"), false)
 * equal(adds('m.ts', was, was + "\nimport { b } from './b.ts'"), true)
 * ```
 */
export let adds = (path: string, was: string, now: string): boolean => {
  let had = runs(parse(path, was))
  return [...runs(parse(path, now))].some((from) => !had.has(from))
}

let literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Whether a module's text can take `name` from the module it asks for by
// `specs`: by saying the name, or by taking that module whole.
let takes = (source: string, name: string, specs: string[]) =>
  name == 'default' ||
  new RegExp(`(?<![\\w$])${literal(name)}(?![\\w$])`).test(source) ||
  specs.some((spec) =>
    new RegExp(
      `(?:\\*(?:\\s+as\\s+[\\w$]+)?\\s+from\\s+|import\\(\\s*)['"]${
        literal(spec)
      }['"]`,
    ).test(source)
  )

/**
 * The modules, by path under `base`, that the `retyped` names of each module
 * can fail: those modules, and each naming one of the names or a declaration
 * whose surface says it, as `info` resolved their imports and `text` reads
 * them. A name is followed only through modules a `wanted` one imports, since
 * no other leads to one. Undefined where one reaches a global, or once more than
 * `most` wanted ones use them: a name used that widely narrows little, and
 * reading every user of it takes longer than checking them.
 */
export let users = (
  retyped: Record<string, string[]>,
  info: Info,
  text: (path: string) => string,
  base: string,
  most = Infinity,
  wanted: (path: string) => boolean = () => true,
): Set<string> | undefined => {
  let resolved = new Map<string, Map<string, string>>()
  let importers = new Map<string, Set<string>>()
  for (let m of info.modules) {
    let to = new Map<string, string>()
    for (let d of m.dependencies ?? []) {
      for (let s of [d.code?.specifier, d.type?.specifier]) {
        if (!s || !d.specifier) continue
        let at = info.redirects[s] ?? s
        to.set(d.specifier, at)
        ;(importers.get(at) ?? importers.set(at, new Set()).get(at)!)
          .add(m.specifier)
      }
    }
    resolved.set(m.specifier, to)
  }
  let path = (url: string) => decodeURIComponent(url.slice(base.length))
  // The wanted modules and all they import, the only ways to one.
  let toward = new Set(
    [...resolved.keys()].filter((u) => u.startsWith(base) && wanted(path(u))),
  )
  for (let u of toward) {
    for (let to of resolved.get(u)?.values() ?? []) toward.add(to)
  }
  let sources = new Map<string, string>()
  let source = (url: string) => {
    let s = sources.get(url)
    if (s == undefined) sources.set(url, s = text(path(url)))
    return s
  }
  let parsed = new Map<string, Module>()
  let of = (url: string) => {
    let m = parsed.get(url)
    if (!m) parsed.set(url, m = read(parse(path(url), source(url))))
    return m
  }
  let found = new Set<string>(Object.keys(retyped))
  let count = 0
  let go: [string, string][] = []
  let queued = new Set<string>()
  let push = (url: string, name: string) => {
    let key = `${url}#${name}`
    if (!queued.has(key)) go.push([url, name])
    queued.add(key)
  }
  for (let [file, names] of Object.entries(retyped)) {
    let url = new URL(file, base).href
    let own = follow(
      of(url),
      new Set(names.flatMap((n) => [n, `*${n}`])),
    )
    if (own.global) return
    for (let name of [...names, ...own.exports]) push(url, name)
  }
  for (let [url, name] of go) {
    for (let at of importers.get(url) ?? []) {
      if (!at.startsWith(base) || !toward.has(at)) continue
      let specs = [...resolved.get(at)!].flatMap(([spec, to]) =>
        to == url ? [spec] : []
      )
      if (!takes(source(at), name, specs)) continue
      let m = of(at)
      let here = (from: string) => resolved.get(at)?.get(from) == url
      let tainted = new Set<string>()
      let touched = false
      for (let i of m.imports) {
        if (!here(i.from)) continue
        if (i.there == name) tainted.add(i.here).add(`*${i.here}`)
        else if (i.there == '*') {
          tainted.add(`${i.here}.${name}`).add(`*${i.here}`)
        }
      }
      for (let spec of resolved.get(at)?.keys() ?? []) {
        if (here(spec)) tainted.add(`${spec}#${name}`).add(`${spec}#*`)
      }
      for (let p of m.passed) {
        if (!here(p.from)) continue
        let as = p.there == name
          ? p.as
          : p.there != '*'
          ? undefined
          : p.as ?? (name == 'default' ? undefined : name)
        if (as) push(at, as), touched = true
      }
      // An import of the name is a use of it, said or not.
      touched ||= m.imports.some((i) => here(i.from) && i.there == name)
      let out = follow(m, tainted)
      if (out.global) return
      if ((touched || out.touched) && !found.has(path(at))) {
        found.add(path(at))
        if (wanted(path(at)) && ++count > most) return
      }
      for (let e of out.exports) push(at, e)
    }
  }
  return found
}
