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
import type { And, Clause } from './ast.ts'
import { pathBy, type Turn, turned } from './held.ts'
import { type MatchPart, parseMatch } from './multi.ts'
import { parse } from './parse.ts'
import { stringify } from './stringify.ts'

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
