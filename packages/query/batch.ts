// Several queries in one line, joined by the variables they share. Each
// `;`-separated bundle describes one entity and is parsed as any query is;
// what this adds is the join. A variable is lifted out of the bundle it is
// written in as a slot (a name, and the path that fills it), and each bundle
// whose names others share is given one `join` clause carrying those others.
// So every bundle that comes out is a query of its own: a store answers it
// under its reader's scopes, with its own fields, order, window or count, and
// nothing after the parser needs to know the line held more than one.

import {
  type And,
  and,
  type Clause,
  directive,
  type Joined,
  present,
  type Slot,
  type Value,
} from './ast.ts'
import { map } from './map.ts'
import { parse, type ParseOpts, QuerySyntax, tokens, valued } from './parse.ts'

// A bundle opens with a clause. A line whose part opens with a word is a
// search that holds a semicolon (`don't stop; now`), as it always was.
let opens = (token: string): boolean =>
  /^[.$!?*#(]/.test(token) || valued(token)

/**
 * The bundles of a line, each as its own text. A `;` ends a bundle where it
 * ends a token, so one inside quotes, a group or a word separates nothing, and
 * a line that is no batch comes back whole.
 *
 * ```ts
 * import { bundles } from '@yaks/query'
 * import { equal } from '@yaks/testing'
 *
 * equal(bundles('$t .task; .comment.target=$t .limit=5'), [
 *   '$t .task',
 *   '.comment.target=$t .limit=5',
 * ])
 * equal(bundles('.doc.title="a; b" .task'), ['.doc.title="a; b" .task'])
 * equal(bundles("don't stop; now"), ["don't stop; now"])
 * ```
 */
export let bundles = (q: string): string[] => {
  if (!q.includes(';')) return [q]
  let parts: string[][] = [[]]
  for (let token of tokens(q)) {
    let ends = token.endsWith(';')
    let text = token.replace(/;+$/, '')
    if (text) parts.at(-1)!.push(text)
    if (ends) parts.push([])
  }
  let held = parts.filter((p) => p.length)
  return held.length > 1 && held.every(([first]) => opens(first))
    ? held.map((p) => p.join(' '))
    : [q]
}

let SPINE = ['entity', 'eid']

// The variable a value names. `$5` is a price, not a name.
let variableIn = (v?: Value | null): string | undefined =>
  v?.kind == 'scalar' ? v.raw.match(/^\$([A-Za-z_]\w*)$/)?.[1] : undefined

// A variable refused where it is written. The summary is fixed grammar
// guidance, as a query's is; the message names the variable, the bundle it is
// written in (`at`) and what is allowed there.
let refusing = (summary: string, name: string, at: string, allowed: string) =>
  new QuerySyntax(`$${name} in ${at}: ${allowed}`, summary)

let misplaced = (name: string, at: string) =>
  refusing(
    'A variable stands inside an alternative or a nested test.',
    name,
    at,
    'it stands inside an alternative or a nested test: write it as a clause ' +
      `of its own, beside the group, as $${name} (.a|.b)`,
  )

// One bundle with its variables lifted out. A property a variable reads must
// hold a value, which is what is left of its clause.
let lifted = (query: And, at: string): Joined => {
  let slots: Slot[] = []
  let clauses = query.clauses.flatMap((c): Clause[] => {
    if (c.kind == 'var' && !c.value) {
      slots.push({ name: c.name, path: SPINE })
      return []
    }
    let name = c.kind == 'pred' && !c.not && !c.where && variableIn(c.value)
    if (!name || c.kind != 'pred') {
      map(c, (x) => {
        let inner = x.kind == 'var'
          ? x.name
          : x.kind == 'pred' && variableIn(x.value)
        if (inner) throw misplaced(inner, at)
        return x
      })
      return [c]
    }
    if (c.op != '=') {
      throw refusing(
        'A variable joins on =.',
        name,
        at,
        `a variable joins on =, not ${c.op}: write .${
          c.path.join('.')
        }=$${name}`,
      )
    }
    slots.push({ name, path: c.path })
    return c.path.join('.') == SPINE.join('.')
      ? []
      : [present(c.path.join('.'))]
  })
  // A bundle that is only its variable is any entity the others leave.
  if (slots.length && !clauses.some(chooses)) {
    clauses.unshift(present(SPINE.join('.')))
  }
  return { query: and(...clauses), slots }
}

// Whether a clause chooses entities, rather than shaping the answer or asking
// for a component beside it.
let chooses = (c: Clause): boolean =>
  !directive(c) && !(c.kind == 'pred' && c.op == '?')

// The bundles a bundle is joined to, itself left out: those sharing a name
// with it, those sharing one with them, and so on.
let reached = (parts: Joined[], from: Joined): Joined[] => {
  let found = [from]
  for (let at of found) {
    let names = new Set(at.slots.map((s) => s.name))
    found.push(
      ...parts.filter((p) =>
        !found.includes(p) && p.slots.some((s) => names.has(s.name))
      ),
    )
  }
  return found.slice(1)
}

/**
 * A line as the queries it holds, one per bundle, each narrowed to the
 * entities the join leaves it. `$name` alone is the bundle's entity, sugar for
 * `.entity.eid=$name`, and `$name` as a value is that property's. A name
 * written twice is an equality; written once it constrains nothing. A
 * directive shapes its own bundle's answer, after the join.
 *
 * A variable refused here is a {@link QuerySyntax}: its summary is fixed
 * grammar guidance, and its message names the variable, the bundle it is
 * written in and what is allowed there.
 *
 * ```ts
 * import { batch, parse } from '@yaks/query'
 * import { equal } from '@yaks/testing'
 *
 * let [tasks, comments] = batch('$t .task .limit=5; .comment.target=$t')
 * equal(tasks.clauses, [
 *   ...parse('.task .limit=5').clauses,
 *   {
 *     kind: 'join',
 *     slots: [{ name: 't', path: ['entity', 'eid'] }],
 *     with: [{
 *       query: parse('.comment.target'),
 *       slots: [{ name: 't', path: ['comment', 'target'] }],
 *     }],
 *   },
 * ])
 * equal(comments.clauses.length, 2)
 * equal(batch('.task; .doc'), [parse('.task'), parse('.doc')])
 * ```
 */
export let batch = (q: string | string[], opts: ParseOpts = {}): And[] => {
  let texts = typeof q == 'string' ? bundles(q) : q
  let asts = texts.map((b) => parse(b, opts))
  // A line of one bundle is read as it always was, but for a `$name` of its
  // own, which no query could hold.
  if (
    asts.length == 1 &&
    !asts[0].clauses.some((c) => c.kind == 'var' && !c.value)
  ) return asts
  let where = (i: number) => `bundle ${i + 1} of ${texts.length}, '${texts[i]}'`
  let parts = asts.map((ast, i) => lifted(ast, where(i)))
  let said = parts.flatMap((p) => p.slots.map((s) => s.name))
  let shared = (s: Slot) => said.indexOf(s.name) != said.lastIndexOf(s.name)
  let chosen = (c: Clause) => chooses(c) && c.kind != 'var'
  return parts.map((part, i) => {
    let slots = part.slots.filter(shared)
    if (!slots.length) {
      let [only] = part.slots
      if (only && !asts[i].clauses.some(chosen)) {
        throw refusing(
          'A variable alone selects every entity.',
          only.name,
          where(i),
          'it alone selects every entity: add a clause that chooses some, ' +
            'or use the same name in another bundle',
        )
      }
      return part.query
    }
    let others = reached(parts, part).map((p) => ({
      query: and(...p.query.clauses.filter(chooses)),
      slots: p.slots.filter(shared),
    }))
    return and(...part.query.clauses, { kind: 'join', slots, with: others })
  })
}
