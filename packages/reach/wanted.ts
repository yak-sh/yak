// A subscription owes each matching row once. Match the changed rows after
// admission and ownership rules, in the same commit that records delivery.
import { after, each } from '@yaks/fp'
import {
  admit,
  type Bundle,
  type Comp,
  type Eid,
  type Graph,
  type Hook,
  type Plugin,
  type ReadOpts,
  type ReadTx,
} from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { and, type Clause, fields, line, parse } from '@yaks/query/core'

/** The delivery a subscription is owed of a row. */
export let deliveryOf = (wanted: Eid, row: Eid): Eid =>
  identityEid('carry', [wanted, row])

/** Where a subscription whose query cannot be asked is told. */
export type Report = (error: unknown, wanted: Eid) => void

let predicate = (c: Clause): boolean =>
  c.kind == 'pred'
    ? !c.where || predicate(c.where)
    : c.kind == 'and' || c.kind == 'or'
    ? c.clauses.every(predicate)
    : false

/** Delivery matches a set of touched rows, not a page, aggregate or rule. */
export let rowQuery = (query: string): ReturnType<typeof parse> => {
  let q = parse(query, { text: false })
  if (!q.clauses.length || !q.clauses.every(predicate)) {
    throw new Error(
      'Give a row filter without paging, projection or aggregation.',
    )
  }
  return q
}

let matched = (
  tx: ReadTx,
  wanted: Bundle,
  opts: ReadOpts,
  report: Report,
): Bundle[] | Promise<Bundle[]> => {
  let failed = (
    error: unknown,
  ): Bundle[] => (report(error, wanted.entity.eid), [])
  try {
    let q = rowQuery(String((wanted.watch as Comp).query))
    let found = tx.read(and(...q.clauses, fields('entity.eid')), opts)
    return found instanceof Promise ? found.catch(failed) : found
  } catch (error) {
    return failed(error)
  }
}

/** Read scope the host grants a subscription in the committing store. */
export type Scope = (g: Graph, person: Eid) => ReadOpts | undefined

let owing =
  (report: Report, scope: Scope): Hook => (bundles, tx, _err, context) => {
    let g = context?.graph as Graph | undefined
    if (
      !bundles.length || context?.admission ||
      !g?.vocab.prop('watch', 'carry') || !g.vocab.comp('carry')
    ) return bundles
    // Delivery receipts do not themselves start deliveries.
    let eids = [
      ...new Set(bundles.filter((b) => !b.carry).map((b) => b.entity.eid)),
    ]
    if (!eids.length) return bundles
    return after(
      tx.read(line`.watch.carry=true&.wake.for&.fields=watch.query,wake.for`),
      (subscriptions) =>
        after(
          each(subscriptions, [] as Bundle[], (out, wanted) => {
            let person = (wanted.wake as Comp).for as Eid
            let opts = scope(g, person)
            if (!opts) return out
            return after(
              matched(tx, wanted, { ...opts, eids }, report),
              (rows) => [
                ...out,
                ...rows.map(({ entity: { eid: row } }): Bundle => ({
                  entity: { eid: deliveryOf(wanted.entity.eid, row) },
                  carry: { row, wanted: wanted.entity.eid },
                })),
              ],
            )
          }),
          (owed) =>
            owed.length
              ? after(
                tx.get(owed.map((b) => b.entity.eid), ['carry']),
                (held) => {
                  let had = new Set(held.map((b) => b.entity.eid))
                  let fresh = admit(
                    owed.filter((b) => !had.has(b.entity.eid)),
                    g.vocab,
                  )
                  return fresh.length
                    ? after(tx.patch(fresh), () => [...bundles, ...fresh])
                    : bundles
                },
              )
              : bundles,
        ),
    )
  }

/** Queue deliveries before the effect pool's commit hook. */
export let wanting = (
  report: Report,
  scope: Scope,
): Plugin => ({
  name: '@yaks/reach/wanted',
  admission: () => true,
  hooks: { commit: owing(report, scope) },
})
