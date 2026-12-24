// The effects this package contributes: `refund_sale` returns a merchant's
// payment under its durable request identity, through the shop its host lends.
import type { Graph } from '@yaks/graph'
import type { Handlers } from '@yaks/effects'
import type { Shops } from '@yaks/host/payments'
import type { Line } from '@yaks/query'

/** What a host lends a store that refunds its sales. */
export type Lent = {
  store?: { graph?: Graph }
  /** the shop this store's app sells through, and the tags its refunds carry;
   * null for a store that holds no app */
  shop?: () => Promise<
    { shops: Pick<Shops, 'refund'>; tags: Record<string, string> } | null
  >
}

/** `refund_sale`, where the host lends a shop. The pool records and retries
 * it; every attempt uses the same provider key. */
export let effects = (
  host: { graph: Graph },
  { store, shop }: Lent = {},
): Handlers =>
  shop
    ? {
      refund_sale: async (event) => {
        let at = await shop()
        if (!at) return
        let graph = store?.graph ?? host.graph
        let { recoverRefund } = await import('./service-refunds.ts')
        await recoverRefund(
          {
            query: async (q) => await graph.read(q as Line),
            apply: async (bs) => await graph.apply(bs, { trusted: true }),
          },
          at.shops,
          event.entity.eid,
          at.tags,
          new Date().toISOString(),
        )
      },
    }
    : {}
