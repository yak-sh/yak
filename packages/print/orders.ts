// The print orders in an app's Store (@yaks/store): reads, writes, and the
// guarded writes that let one continuation win.
import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import type { Store } from '@yaks/store'
import { type Order, type Patch, type Repository } from './fulfillment.ts'
import type { ServicePorts } from './service.ts'

export let scheduled = async (
  ports: ServicePorts,
  order: string,
  delay = 0,
  // The command a running step was called by: the same one, not looked up.
  tool?: string,
  every = '1m',
) => {
  if (!tool) {
    let [row] = await ports.store.query<{ entity: { eid: string } }>(
      '.tool.name=print_step',
    )
    if (!row) throw new Error('The print fulfillment command is not installed')
    tool = row.entity.eid
  }
  return {
    entity: { eid: order },
    call: { to: tool, args: { order } },
    wake: {
      at: new Date(Date.parse(ports.now()) + delay).toISOString(),
      every,
    },
  }
}

export let repository = (store: Store): Repository => ({
  read: async (id) => {
    let [order] = await store.query<Order>(`.entity.eid=${id}`)
    if (!order?.print_order) throw new Error('Print order is missing')
    return order
  },
  patch: async (id: string, patch: Patch, also: Bundle[] = []) => {
    await store.apply([{ entity: { eid: id }, ...patch }, ...also])
  },
  receipt: (id, receipt, previous, also = []) =>
    store.guarded([{
      entity: { eid: id },
      print_receipt: receipt,
      $was: {
        print_receipt: {
          status: token(previous?.status),
          changed: token(previous?.changed),
        },
      },
    }, ...also]),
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
