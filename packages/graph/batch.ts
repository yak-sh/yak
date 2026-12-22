// A batch answered: one answer per bundle of a line (@yaks/query batch.ts), in
// the order written. Each bundle is a query that already carries its join, so
// a store answers it as it answers any read, under the reader's scopes and
// through the plugins' hooks. Two graphs cannot: one whose storage passes its
// queries on to several stores, none of which holds every bundle, and one that
// answers a caller through a view, whose rows no store joins. For those the
// join is made here, over the values each bundle's variables take.

import {
  type And,
  and,
  type Clause,
  directive,
  eq,
  fields,
  type Join,
  type Joined,
  list,
  type Slot,
  stringify,
} from '@yaks/query/core'
import { aggregate, type Reduced, reduced } from './aggregate.ts'
import type { Bundle, Comp, Eid } from './bundle.ts'
import { Refused } from './errors.ts'
import type { Graph } from './graph.ts'
import type { ReadOpts } from './storage.ts'

/** One bundle's answer: the entities it selects, or the reduction it asks. */
export type Answer = Bundle[] | Reduced

type Vars = ReadonlyMap<string, string>
type Found = { eid: Eid; vars: Vars }

let joinOf = (q: And): Join | undefined =>
  q.clauses.find((c): c is Join => c.kind == 'join')

let itself = (s: Slot) => s.path.join('.') == 'entity.eid'

// The values a row gives a bundle's slots, or none where one is absent or two
// slots of a name disagree.
let valued = (slots: Slot[], b: Bundle): Found[] => {
  let vars = new Map<string, string>()
  for (let s of slots) {
    let v = itself(s)
      ? b.entity.eid
      : (b[s.path[0]] as Comp | undefined)?.[s.path[1]]
    if (v == null) return []
    let key = String(v)
    if (vars.has(s.name) && vars.get(s.name) != key) return []
    vars.set(s.name, key)
  }
  return [{ eid: b.entity.eid, vars }]
}

/** The entities of the first set that some row of every other set agrees with
 * on each shared name. The sets come in the order their names reach them. */
let agreeing = ([mine, ...others]: Found[][]): Eid[] => {
  let filed = others.map(() => new Map<string, Map<string, Found[]>>())
  // A set's rows holding `value` under `name`, filed on the first ask.
  let under = (i: number, name: string, value: string): Found[] => {
    let by = filed[i].get(name)
    if (!by) {
      filed[i].set(name, by = new Map())
      for (let row of others[i]) {
        let key = row.vars.get(name)!
        let held = by.get(key)
        if (held) held.push(row)
        else by.set(key, [row])
      }
    }
    return by.get(value) ?? []
  }
  let some = (i: number, vars: Vars): boolean => {
    if (i == others.length) return true
    if (!others[i].length) return false
    let shared = [...others[i][0].vars.keys()].filter((n) => vars.has(n))
    return under(i, shared[0], vars.get(shared[0])!).some((row) =>
      shared.every((n) => row.vars.get(n) == vars.get(n)) &&
      some(i + 1, new Map([...vars, ...row.vars]))
    )
  }
  return [...new Set(mine.filter((r) => some(0, r.vars)).map((r) => r.eid))]
}

/**
 * The answers of a batch, one per query, in order.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { answers, graph } from '@yaks/graph'
 * import { batch } from '@yaks/query'
 * import { ram } from '@yaks/ram'
 * import { loadVocab } from '@yaks/vocab'
 *
 * let vocab = loadVocab({
 *   $defs: {
 *     book: { component: true, properties: { title: { type: 'string' } } },
 *     review: {
 *       component: true,
 *       properties: { book: { type: 'string', ref: 'entity' } },
 *     },
 *   },
 * })
 * let g = graph({ storage: ram(vocab), vocab })
 * await g.apply([
 *   { entity: { eid: 'b1' }, book: { title: 'Dune' } },
 *   { entity: { eid: 'b2' }, book: { title: 'Emma' } },
 *   { entity: { eid: 'r1' }, review: { book: 'b1' } },
 * ])
 * let [books, reviews] = await answers(
 *   g,
 *   batch('$b .book; .review.book=$b .count'),
 * )
 * equal((books as { entity: { eid: string } }[]).map((b) => b.entity.eid), [
 *   'b1',
 * ])
 * equal(reviews, { count: 1 })
 * ```
 */
export let answers = (
  graph: Pick<Graph, 'read' | 'rows' | 'view' | 'storage'>,
  queries: And[],
  opts?: ReadOpts,
): Promise<Answer[]> => {
  let one = async (q: And): Promise<Answer> => {
    let op = aggregate(q)
    return op
      ? reduced(op, await graph.rows(q, opts))
      : await graph.read(q, opts)
  }
  // Two bundles of a batch are joined to the same third, which is read once.
  let read = new Map<string, Promise<Found[]>>()
  let found = ({ query, slots }: Joined): Promise<Found[]> => {
    let far = slots.find((s) => !itself(s) && s.path.length != 2)
    if (far) {
      throw new Refused(
        `$${far.name} reads .${far.path.join('.')} through a reference, ` +
          'which this graph cannot join across stores: give the entity ' +
          'between them a bundle of its own',
      )
    }
    let paths = slots.filter((s) => !itself(s)).map((s) => s.path.join('.'))
    let asked = and(
      ...query.clauses,
      fields(...paths.length ? paths : ['entity.eid']),
    )
    let key = JSON.stringify([stringify(asked), slots])
    let held = read.get(key)
    if (!held) {
      held = Promise.resolve(graph.read(asked, opts))
        .then((rows) => rows.flatMap((b) => valued(slots, b)))
      read.set(key, held)
    }
    return held
  }
  let apart = async (q: And, join: Join): Promise<Answer> => {
    let own = q.clauses.filter((c): c is Clause => c !== join)
    let query = and(
      ...own.filter((c) => !directive(c) && !(c.kind == 'pred' && c.op == '?')),
    )
    let sets = await Promise.all(
      [{ query, slots: join.slots }, ...join.with].map(found),
    )
    let eids = agreeing(sets)
    if (eids.length) return one(and(eq('entity.eid', list(...eids)), ...own))
    let op = aggregate(q)
    return op ? reduced(op, []) : []
  }
  return Promise.all(queries.map(async (q) => {
    let join = joinOf(q)
    return join && (graph.storage.apart || await graph.view(q, opts))
      ? apart(q, join)
      : one(q)
  }))
}
