// The print orders in an app's Store (@yaks/store): reads, writes, and the
// guarded writes that let one continuation win.
import { token } from '@yaks/graph/sha256'
import type { Store } from '@yaks/store'
import { type Order, type Patch, type Repository } from './fulfillment.ts'

export let repository = (store: Store): Repository => ({
  read: async (id) => {
    let [order] = await store.query<Order>(`.entity.eid=${id}`)
    if (!order?.print_order) throw new Error('Print order is missing')
    return order
  },
  patch: async (id: string, patch: Patch) => {
    await store.apply([{ entity: { eid: id }, ...patch }])
  },
  receipt: (id, receipt, previous) =>
    store.guarded([{
      entity: { eid: id },
      print_receipt: receipt,
      $was: {
        print_receipt: {
          status: token(previous?.status),
          changed: token(previous?.changed),
        },
      },
    }]),
  // Only a compare-and-set loser is expected. A closed graph or malformed
  // write remains a failure and reaches the platform reporter.
  claim: (id, intent, previous) =>
    store.guarded([{
      entity: { eid: id },
      print_submission: intent,
      $was: {
        print_submission: {
          reference: token(previous?.reference),
          attempt: token(previous?.attempt),
        },
      },
    }]),
})
