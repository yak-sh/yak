// A query the graph keeps (a board's, a builder's, a rule's match): resolved
// in its writer's namespace and stored with identities, so a rename of any
// word it names leaves it meaning what it meant, and nothing rewrites it. Each
// reader gets it back written in its own labels.
//
// A name is read where it stands in its path: a component, then one of its
// properties, then past a reference another component, or past a reverse
// association a property of the component it reaches. A name the vocabulary
// gives no identity (a reverse association, a relation, the spine's eid, a
// word with no `$id` yet) is kept as written.

import type { Vocab } from '@yaks/vocab'
import type { And, Clause, Value } from './ast.ts'
import { type MatchPart, parseMatch } from './multi.ts'
import { parse } from './parse.ts'
import { stringify } from './stringify.ts'

// A path turned name by name, from the component whose property may come
// first (a reverse test's child, past its association): the names, and the
// component the path ends on.
type Turn = {
  path: (path: string[], from?: string) => [string[], string?]
  kind: (name: string) => string
}
let kindValue = (value: Value, kind: Turn['kind']): Value => {
  if (value.kind == 'scalar') return { ...value, raw: kind(value.raw) }
  if (value.kind == 'list') {
    return {
      ...value,
      items: value.items.map((v) =>
        v.kind == 'scalar' ? { ...v, raw: kind(v.raw) } : v
      ),
    }
  }
  return value
}

// The clauses with every path turned. Unturned, a clause is itself.
let turned = (c: Clause, turn: Turn, from?: string): Clause => {
  let one = (path: string[]) => turn.path(path, from)[0]
  switch (c.kind) {
    case 'and':
    case 'or':
      return { ...c, clauses: c.clauses.map((x) => turned(x, turn, from)) }
    case 'pred': {
      let [path, at] = turn.path(c.path, from)
      return {
        ...c,
        path,
        ...c.path.length == 1 && c.path[0] == 'kind' && c.op == '=' && c.value
          ? { value: kindValue(c.value, turn.kind) }
          : {},
        ...c.where ? { where: turned(c.where, turn, at) } : {},
      }
    }
    case 'walk':
    case 'distinct':
    case 'tally':
      return { ...c, path: one(c.path) }
    case 'fields':
      return {
        ...c,
        fields: c.fields.map((f) => ({ ...f, path: one(f.path) })),
      }
    case 'order': {
      let down = c.value.startsWith('-') ? '-' : ''
      let path = one(c.value.slice(down.length).split('.'))
      return { ...c, value: down + path.join('.') }
    }
    case 'ensure':
    case 'mutable': {
      let [comp, prop] = one(c.prop ? [c.comp, c.prop] : [c.comp])
      return { ...c, comp, ...prop ? { prop } : {} }
    }
    case 'gate':
    case 'resource':
    case 'gone':
      return { ...c, comp: one([c.comp])[0] }
    default:
      return c
  }
}

let rewritten = (q: string, turn: Turn): string => {
  let opts = { hashResources: true }
  let changed = false
  let rewrite = (part: MatchPart): MatchPart => {
    if (part.kind == 'collection') {
      return { ...part, parts: part.parts.map(rewrite) }
    }
    let out = turned(part.query, turn)
    changed ||= JSON.stringify(out) != JSON.stringify(part.query)
    return { ...part, query: out as And }
  }
  let print = (part: MatchPart): string =>
    part.kind == 'pattern'
      ? stringify(part.query)
      : (part.none ? '![' : '[') + part.parts.map(print).join('; ') + ']'
  let parts: MatchPart[]
  try {
    // The text parser can accept a collection as free text or part of a
    // property's value. Read the match structure before allowing text terms.
    parts = parseMatch(q, { ...opts, text: false })
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    parts = [{ kind: 'pattern', query: parse(q, opts) }]
  }
  let out = parts.map(rewrite)
  return changed ? out.map(print).join('; ') : q
}

let pathBy = (v: Vocab, word: (name: string, id?: string) => string): Turn => {
  let kindOf = (name: string) => {
    let kind = v.kind(name)
    return word(kind?.name ?? name, kind?.id)
  }
  let path: Turn['path'] = (path, from) => {
    let at = from
    let out = path.map((name) => {
      let p = at ? v.prop(at, name) : undefined
      let assoc = !p && v.assoc(name)
      let comp = !p && !assoc ? v.held(name) : undefined
      at = assoc ? assoc.comp : comp
      if (p) return word(p.prop, p.id)
      if (comp) return word(comp, v.comp(comp)?.id)
      if (assoc) return name
      return kindOf(name)
    })
    return [out, at]
  }
  return { path, kind: kindOf }
}

let translating = (from: Vocab, to: Vocab): Turn =>
  pathBy(from, (name, id) => {
    let w = id && to.word(id)
    return !w ? name : 'kind' in w ? w.kind : w.prop ?? w.comp
  })

/** A query path written in another vocabulary's labels. */
export let rewordedPath = (path: string, from: Vocab, to: Vocab): string =>
  from === to ? path : translating(from, to).path(path.split('.'))[0].join('.')

/** The same query in another vocabulary's labels. Built queries stay built. */
export let reworded = <Q extends string | Clause>(
  q: Q,
  from: Vocab,
  to: Vocab,
): Q => {
  if (from === to) return q
  let turn = translating(from, to)
  return (typeof q == 'string' ? rewritten(q, turn) : turned(q, turn)) as Q
}

/**
 * A query as the graph keeps it: every component, property and kind it names
 * written as its identity, read as `v`'s reader reads it (`Vocab.in`). A bare
 * label that means several words is refused (`Ambiguous`), naming the full
 * labels to write instead.
 *
 * ```ts
 * import { identified, labeled } from '@yaks/query'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal } from '@yaks/testing'
 *
 * let [NS, TRIP, EUROS] = [1, 2, 3].map(() => crypto.randomUUID())
 * let v = loadVocab({
 *   $id: `urn:uuid:${NS}`,
 *   label: 'yourname/trip',
 *   $defs: {
 *     cost: {
 *       $id: `urn:uuid:${TRIP}`,
 *       component: true,
 *       properties: { euros: { $id: `urn:uuid:${EUROS}`, type: 'number' } },
 *     },
 *   },
 * })
 * let kept = identified('.cost.euros>10 .order=-cost.euros', v)
 * equal(kept, `.${TRIP}.${EUROS}>10&.order=-${TRIP}.${EUROS}`)
 * equal(labeled(kept, v), '.cost.euros>10&.order=-cost.euros')
 * ```
 */
export let identified = (q: string, v: Vocab): string =>
  rewritten(q, pathBy(v, (name, id) => id ?? name))

/**
 * A kept query written in a reader's labels: each identity as the name `v`'s
 * reader writes its word by, bare where that reads back to it and in full
 * otherwise. Every other name is kept as written.
 */
export let labeled = (q: string, v: Vocab): string => {
  let label = (name: string) => {
    let w = v.word(name)
    return !w ? name : 'kind' in w ? w.kind : w.prop ?? w.comp
  }
  return rewritten(q, { path: (path) => [path.map(label)], kind: label })
}
