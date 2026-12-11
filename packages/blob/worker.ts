// `@yaks/blob/worker`: what this package adds to a Worker (@yaks/workerd
// `compose`): the queue that keeps a second bucket's copy of chosen keys of a
// first (./copy.ts `copies`). Its options, as a Worker's config gives them:
//
// - `queue`: the queue's name, which the first bucket's event notifications
//   for created objects are sent to, and its sweeps
// - `from`, `to`: the bucket copied and the bucket copied into, as bindings
// - `send`: the same queue as a producer binding, which a sweep sends on
// - `keys`: a regular expression for the keys copied
//
// A Worker with no `to` bound keeps no copy, and a batch delivered to it
// anyway is refused, so it waits for one. The copier loads with the first
// batch, so a Worker woken for anything else never evaluates it.
import type { Bucket } from './object.ts'
import type { Batch, Sender } from './copy.ts'

type Options = {
  queue: string
  from: Bucket
  to?: Bucket
  send: Sender
  keys: string
}

export let queues = (
  o: Options,
): Record<string, (batch: Batch) => Promise<void>> => ({
  [o.queue]: async (batch: Batch): Promise<void> => {
    if (!o.to) throw new Error(`no bucket to copy ${o.queue} into`)
    let { copies } = await import('./copy.ts')
    await copies({
      from: o.from,
      to: o.to,
      send: o.send,
      keys: new RegExp(o.keys),
    })(batch)
  },
})
