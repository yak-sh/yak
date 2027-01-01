// Who wants a row is a subscription of its own: `wake{for}` and
// `watch{query, carry: true}` (@yaks/wake). Whatever writes the row, a person,
// a step or a letter's arrival, names nobody and no place. This rule finds the
// subscriptions a write's rows match and owes each a delivery in the same
// commit, `carry{row, wanted}`; where its person's graph is, only the sender
// (./effects.ts) asks. A delivery's eid comes from the two it names, so a row
// is owed to a subscription once however often it is written.
//
// The match is asked of the whole store, not as the subscription's person, so
// a host lets only whom it trusts write one.
import { after, each } from '@yaks/fp'
import {
  admit,
  type Bundle,
  type Comp,
  type Eid,
  type Graph,
  type Hook,
  match,
  type Plugin,
  reads,
  type ReadTx,
} from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'

/** The delivery a subscription is owed of a row. */
export let deliveryOf = (wanted: Eid, row: Eid): Eid =>
  identityEid('carry', [wanted, row])

/** Where a subscription whose query cannot be asked is told. It never refuses
 * the write. */
export type Report = (error: unknown, wanted: Eid) => void

let matched = (
  tx: ReadTx,
  vocab: Vocab,
  wanted: Bundle,
  batch: Bundle[],
  report: Report,
): Eid[] | Promise<Eid[]> => {
  let eid = wanted.entity.eid
  let failed = (error: unknown): Eid[] => (report(error, eid), [])
  try {
    let plan = match(String((wanted.watch as Comp).query))
    let found = after(
      tx.bindings!([plan], batch, reads(plan, vocab)),
      ([rows = []]) =>
        rows.flatMap(({ entities: [row] }) => row ? [row as Eid] : []),
    )
    return found instanceof Promise ? found.catch(failed) : found
  } catch (error) {
    return failed(error)
  }
}

let owing = (report: Report): Hook => (bundles, tx, _err, context) => {
  let vocab = (context?.graph as Graph | undefined)?.vocab
  if (
    !bundles.length || context?.admission || !tx.bindings ||
    !vocab?.prop('watch', 'carry') || !vocab.comp('carry')
  ) return bundles
  return after(
    tx.read(line`.watch.carry=true&.wake.for&.fields=watch.query`),
    (subscriptions) =>
      after(
        each(subscriptions, [] as Bundle[], (out, wanted) =>
          after(
            matched(tx, vocab, wanted, bundles, report),
            (rows) => [
              ...out,
              ...[...new Set(rows)].map((row): Bundle => ({
                entity: { eid: deliveryOf(wanted.entity.eid, row) },
                carry: { row, wanted: wanted.entity.eid },
              })),
            ],
          )),
        (owed) =>
          owed.length
            ? after(
              tx.get(owed.map((b) => b.entity.eid), ['carry']),
              (held) => {
                let had = new Set(
                  held.filter((b) => b?.carry).map((b) => b.entity.eid),
                )
                return [
                  ...bundles,
                  ...admit(owed.filter((b) => !had.has(b.entity.eid)), vocab),
                ]
              },
            )
            : bundles,
      ),
  )
}

/** The rule, for a store whose subscriptions may want rows themselves. */
export let wanting = (
  report: Report = (error, wanted) =>
    console.error(`subscription ${wanted} cannot be matched —`, error),
): Plugin => ({
  name: '@yaks/reach/wanted',
  admission: () => true,
  hooks: { rules: owing(report) },
})
