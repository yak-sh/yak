// Bind refund recovery to the app effect pool and merchant provider.
import type { Line } from '@yaks/query'
import type { Meta } from '@yaks/platform/meta'
import { recoverRefund } from '@yaks/platform/service-refunds'
import type { Stored } from './graph.ts'
import { shops } from './payments.ts'
import type { Handler } from '@yaks/effects'
import { caught } from '@yaks/workerd/defects'

/** The pool records and retries this work; every attempt uses the same
 * provider key. Its failures are also reported at this catch. */
export let refundSale =
  (at: Pick<Stored, 'graph' | 'app' | 'env'>): Handler => async (event) => {
    if (!at.app) return
    let { directoryOf } = await import('./directory.ts')
    if (!at.env.STORE) throw new Error('refund effect has no directory')
    let found = await directoryOf(at.env.STORE).appAt(at.app)
    if (!found) throw new Error('refund effect lost its merchant app')
    let store: Meta = {
      query: async (q) => await at.graph.read(q as Line),
      apply: async (bs) => await at.graph.apply(bs, { trusted: true }),
    }
    try {
      await recoverRefund(store, await shops(at.env), event.entity.eid, {
        app: found.app.slug,
        space: found.space.eid,
      }, new Date().toISOString())
    } catch (error) {
      caught(error, { request: 'refund sale', app: at.app })
      throw error
    }
  }
