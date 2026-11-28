// Keep app writes in an identity-scoped outbox and send peer values on the
// same connection that watches the store.
import type { Bundle } from '@yaks/graph'
import { comps } from '@yaks/graph/bundle'
import { durableOutbox, type Outbox } from '@yaks/sync'
import type { Clock } from '@yaks/fp'
import type { Vocab } from '@yaks/vocab'
import { type Patch, type Receipt, relayed, split } from './remote-relay.ts'

type Batch = { entities: Patch[] }
type Queue = Outbox<Batch, Receipt>

export type Writing = {
  scope: string
  identity: (recovering?: boolean) => Promise<string | null>
  send: (key: string, batch: Batch) => Promise<Receipt>
  words: () => Promise<Record<string, { sync?: string }>>
  vocab: Pick<Vocab, 'def'>
  clock: Clock
  relay: (bundles: Bundle[]) => void
}

export let writes = (opts: Writing): {
  apply: (input: Patch | Patch[], opts?: { key?: string }) => Promise<Receipt>
  outbox: Omit<Queue, 'submit'>
} => {
  let queue: Queue | undefined
  let starting: Promise<void> | undefined
  let closed = false
  let listeners = new Set<() => void>()
  let notify = () => {
    for (let fn of listeners) fn()
  }
  let boot = () =>
    starting ??= opts.identity(true).then(async (person) => {
      if (closed) throw new Error('Write outbox is closed')
      queue = durableOutbox({
        scope: `${opts.scope}:${person ?? 'anonymous'}`,
        timer: (fn, ms) => opts.clock.after(ms, fn),
        cancelTimer: (cancel) => (cancel as () => void)(),
        send: async (key, payload) => {
          let current = await opts.identity()
          if (closed) throw new Error('Write outbox is closed')
          if (current !== person) {
            throw new Error(
              'Write is unsaved: the signed-in person has changed',
            )
          }
          return opts.send(key, payload)
        },
      })
      queue.onPending(notify)
      await queue.ready
      notify()
    }).catch((error) => {
      starting = undefined
      throw error
    })
  let outbox = {
    get ready() {
      return boot()
    },
    pending: () => queue?.pending() ?? [],
    onPending: (fn: () => void) => {
      listeners.add(fn)
      void boot().catch(() => {})
      return () => listeners.delete(fn)
    },
    retry: async (key: string) => {
      await boot()
      await queue!.retry(key)
    },
    forget: async (key: string) => {
      await boot()
      await queue!.forget(key)
    },
    close: () => {
      closed = true
      queue?.close()
      listeners.clear()
    },
  }
  // IndexedDB itself detects when the browser denies access in a sandbox.
  if ('indexedDB' in globalThis) void boot().catch(() => {})
  let apply = async (
    input: Patch | Patch[],
    { key }: { key?: string } = {},
  ): Promise<Receipt> => {
    let entities = structuredClone(Array.isArray(input) ? input : [input])
    let declared = entities.some((b) => b && comps(b as Bundle).length)
      ? await opts.words()
      : {}
    let batch = split(entities, declared)
    let receipt: Receipt = { ok: true, aliases: {}, bundles: [] }
    if (batch.stored.length || !batch.relay.length) {
      await boot()
      receipt = await queue!.submit({ entities: batch.stored }, key)
    }
    if (!batch.relay.length) return receipt
    let { sent, answer } = relayed(
      batch.relay,
      receipt,
      batch.unnamed,
      opts.vocab,
    )
    opts.relay(sent)
    return answer
  }
  return { apply, outbox }
}
