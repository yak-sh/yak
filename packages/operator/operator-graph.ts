// The platform's admin's door onto a space's Operator store (sweep.ts
// `graphing`, `yak admin query|apply --operator`): a query, or bundles
// applied as the admin. The kernel names the space and the actor; the store's
// rules, journal and trash hold as for any write.
import type { FetchCall } from '@yaks/store/door'
import type { Bundle } from '@yaks/graph'

/** The path the Operator's object answers it on, for the kernel alone. */
export let GRAPH = '/graph'

/** The header an applied batch answers with when the store has spent its share
 * of a window's rows: how many milliseconds to wait before the next batch, so
 * a copy of many rows never reaches the store's ceiling. */
export let PACE = 'x-yak-pace'

/** What is asked: the store's `words`, a query line, or bundles applied by `by`, rehearsed when
 * `check`. When `carried`, the bundles keep the stamps they hold (rows copied
 * from another graph), and `by` is not stamped. */
export type Graphed = {
  q?: string
  words?: boolean
  bundles?: Bundle[]
  by?: string
  check?: boolean
  carried?: boolean
}

/** A space's Operator store as the kernel reads and writes it, over `ask`, the
 * kernel's call to the object holding it. */
export let graphOver = (
  ask: (make: () => Request, options?: FetchCall) => Promise<Response>,
): {
  read(q: string): Promise<Bundle[]>
  apply(bundles: Bundle[], by: string): Promise<unknown>
} => {
  let send = async (asked: Graphed) => {
    let r = await ask(
      () =>
        new Request(`https://builder${GRAPH}`, {
          method: 'POST',
          headers: {
            'x-yak-kernel': '1',
            'content-type': 'application/json',
          },
          body: JSON.stringify(asked),
        }),
      { replayable: !asked.bundles },
    )
    if (!r.ok) throw new Error(`operator graph ${r.status}: ${await r.text()}`)
    return await r.json()
  }
  return {
    read: async (q) => await send({ q }) as Bundle[],
    apply: (bundles, by) => send({ bundles, by }),
  }
}
