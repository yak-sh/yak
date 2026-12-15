import ts from 'typescript'
import { importing } from '@yaks/testing/deps'
import { isDeepStrictEqual } from 'node:util'

// A statement is a declaration (`names`), an import binding names (`binds`),
// or other top-level code.
type Statement = { names?: string[]; binds?: string[]; code: string }

// Each value an import brings into scope: where from, by what name there, and
// what it is called here. Type imports bring none.
let bound = (s: ts.ImportDeclaration, file: ts.SourceFile): Statement[] => {
  let clause = s.importClause!
  let from = [s.moduleSpecifier.getText(file), s.attributes?.getText(file)]
  let named = clause.namedBindings
  let binding = (there: string, here: string) => ({
    binds: [here],
    code: JSON.stringify([...from, there, here]),
  })
  return [
    ...clause.name ? [binding('default', clause.name.text)] : [],
    ...!named
      ? []
      : ts.isNamespaceImport(named)
      ? [binding('*', named.name.text)]
      : named.elements.filter((e) => !e.isTypeOnly).map((e) =>
        binding((e.propertyName ?? e.name).text, e.name.text)
      ),
  ]
}

let statements = (file: ts.SourceFile): Statement[] => {
  return file.statements.flatMap((s): Statement[] => {
    if (
      ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) ||
      ts.isImportDeclaration(s) && s.importClause?.isTypeOnly ||
      ts.isExportDeclaration(s) && s.isTypeOnly
    ) return []
    let code = s.getText(file)
    // An import for its effect alone is top-level code.
    if (ts.isImportDeclaration(s) && s.importClause) return bound(s, file)
    if (ts.isVariableStatement(s)) {
      let bindings = s.declarationList.declarations.map((d) => d.name)
      if (bindings.every(ts.isIdentifier)) {
        return [{ names: bindings.map((n) => n.text), code }]
      }
    }
    if (
      (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) ||
        ts.isEnumDeclaration(s)) && s.name
    ) return [{ names: [s.name.text], code }]
    return [{ code }]
  })
}

let byName = (statements: Statement[]) => {
  let found = new Map<string, string[]>()
  for (let { names, code } of statements) {
    for (let name of names ?? []) {
      let prior = found.get(name) ?? []
      prior.push(code)
      found.set(name, prior)
    }
  }
  return found
}

let order = (one: Statement[], other: Statement[]) => {
  let key = ({ names, code }: Statement) => JSON.stringify(names ?? code)
  let shared = new Set(other.map(key))
  return one.map(key).filter((k) => shared.has(k))
}

// The names an import binds afresh, binds no more, or brings from elsewhere.
let rebound = (was: Statement[], now: Statement[]) => {
  let codes = (all: Statement[]) => new Set(all.map((s) => s.code))
  let a = codes(was), b = codes(now)
  return new Set([
    ...was.filter((s) => !b.has(s.code)),
    ...now.filter((s) => !a.has(s.code)),
  ].flatMap((s) => s.binds ?? []))
}

// Whether code says one of `names`, other than as a property.
let saying = (names: Set<string>) => {
  let words = [...names].map((n) => n.replace(/\$/g, '\\$&'))
  let re = new RegExp(`(?<![\\w$.])(?:${words.join('|')})(?![\\w$])`)
  return (code: string) => words.length > 0 && re.test(code)
}

/** Changed top-level declarations, with `*` for changes to the module's
 * other runtime statements or their order. An edited import changes what
 * says the names it binds: the declarations, or the top-level code. */
let declarations = (before: ts.SourceFile, after: ts.SourceFile) => {
  let all = [statements(before), statements(after)]
  let [was, now] = all.map((a) => a.filter((s) => !s.binds))
  let [from, to] = all.map((a) => a.filter((s) => s.binds))
  let says = saying(rebound(from, to))
  let opaque = (all: Statement[]) => all.flatMap((s) => s.names ? [] : [s.code])
  let same = (a: unknown, b: unknown) => JSON.stringify(a) == JSON.stringify(b)
  let moved = !same(order(was, now), order(now, was))
  let a = byName(was), b = byName(now)
  let rebinds = [...was, ...now].filter((s) => says(s.code))
  return [
    ...new Set([
      ...moved || !same(opaque(was), opaque(now)) ||
          rebinds.some((s) => !s.names)
        ? ['*']
        : [],
      ...[...new Set([...a.keys(), ...b.keys()])].filter((name) =>
        !same(a.get(name), b.get(name))
      ),
      ...rebinds.flatMap((s) => s.names ?? []),
    ]),
  ]
}

// A declared return type keeps a function body's inference local to the
// function. Compare everything outside such bodies, including types,
// imports, parameters and top-level assignments.
let outsideBodies = (file: ts.SourceFile) => {
  let bodies = file.statements.flatMap((s) => {
    if (ts.isFunctionDeclaration(s) && s.type && s.body) return [s.body]
    if (!ts.isVariableStatement(s)) return []
    return s.declarationList.declarations.flatMap(({ initializer: fn }) =>
      fn && ts.isArrowFunction(fn) && fn.type ? [fn.body] : []
    )
  })
  let at = 0
  return [
    ...bodies.map((body) => {
      let text = file.text.slice(at, body.getStart(file))
      at = body.getEnd()
      return text
    }),
    file.text.slice(at),
  ]
}

/** What runtime names changed and whether the edit is confined to bodies
 * whose callable types are declared outside the edited text. */
export let compared = (path: string, was: string, now: string) => {
  let before = ts.createSourceFile(path, was, ts.ScriptTarget.Latest)
  let after = ts.createSourceFile(path, now, ts.ScriptTarget.Latest)
  return {
    names: declarations(before, after),
    bodies: /\.[mc]?tsx?$/.test(path) && ts.isExternalModule(before) &&
      ts.isExternalModule(after) && importing(was) == importing(now) &&
      JSON.stringify(outsideBodies(before)) ==
        JSON.stringify(outsideBodies(after)),
  }
}

let testCall = (statement: ts.Statement, file: ts.SourceFile) => {
  if (!ts.isExpressionStatement(statement)) return
  let call = statement.expression
  if (!ts.isCallExpression(call)) return
  let callee = call.expression.getText(file)
  let [name] = call.arguments
  if (
    (callee == 'test' || callee == 'Deno.test') &&
    name && ts.isStringLiteralLike(name)
  ) return name.text
}

let testFile = (path: string, text: string) => {
  let file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest)
  let setup: string[] = []
  let tests = new Map<string, string>()
  for (let statement of file.statements) {
    let name = testCall(statement, file)
    if (name == undefined) setup.push(statement.getText(file))
    else if (tests.has(name)) return
    else tests.set(name, statement.getText(file))
  }
  return { setup, tests }
}

/** Changed and added named cases when the file's setup and existing case
 * order still match. An ambiguous or removed case calls for the whole file. */
export let changedCases = (path: string, before: string, after: string) => {
  let was = testFile(path, before), now = testFile(path, after)
  if (!was || !now || !isDeepStrictEqual(was.setup, now.setup)) return
  let existing = [...now.tests.keys()].filter((name) => was.tests.has(name))
  if (!isDeepStrictEqual([...was.tests.keys()], existing)) return
  let changed = [...now.tests].filter(([name, text]) =>
    was.tests.get(name) != text
  ).map(([name]) => name)
  return changed.length ? changed : undefined
}
