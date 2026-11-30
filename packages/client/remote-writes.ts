// Keep app writes in an identity-scoped outbox and send peer values on the
// same connection that watches the store.
import type { Bundle, Eid } from '@yaks/graph'
import { comps } from '@yaks/graph/bundle'
import { mint } from '@yaks/graph/identity'
import { durableOutbox, type Outbox, type Pending } from '@yaks/sync'
import type { Clock } from '@yaks/fp'
import type { Vocab } from '@yaks/vocab'
import { type Patch, type Receipt, relayed, split } from './remote-relay.ts'
import { imageOf } from './remote-edit.ts'

type Batch = { entities: Patch[]; image?: Bundle[] }
type Queue = Outbox<Batch, Receipt>

/** The page shows these bundles now. The receipt follows when sync succeeds. */
export type Edit = {
  key: string
  bundles: Bundle[]
  confirmed: Promise<Receipt>
}

export type Writing = {
  scope: string
  identity: (recovering?: boolean) => Promise<string | null>
  send: (
    key: string,
    batch: Pick<Batch, 'entities'>,
    person: string | null,
  ) => Promise<Receipt>
  /** The transport verifies the queue owner when it sends the write. */
  checksOwner?: () => boolean
  words: () => Promise<Record<string, { sync?: string }>>
  vocab: Pick<Vocab, 'def'>
  clock: Clock
  relay: (bundles: Bundle[]) => void
  changed: () => void
  accepted: (image: Bundle[], receipt: Receipt) => void
}

export let writes = (opts: Writing): {
  apply: (input: Patch | Patch[], opts?: { key?: string }) => Promise<Receipt>
  edit: (input: Patch | Patch[], opts?: { show?: Patch[] }) => Edit
  images: () => ReadonlyMap<Eid, Bundle[]>
  issue: (eid: Eid) => string | undefined
  outbox: Omit<Queue, 'submit'> & { syncing: () => boolean }
} => {
  let queue: Queue | undefined
  let starting: Promise<void> | undefined
  let closed = false
  let listeners = new Set<() => void>()
  let preparing = new Map<string, Pending<Batch>>()
  let byEid = new Map<Eid, Bundle[]>()
  let issues = new Map<Eid, string>()
  let kept: Pending<Batch>[] = []
  let pending = () => [...kept, ...preparing.values()]
  let notify = () => {
    byEid = new Map()
    issues = new Map()
    for (let entry of pending()) {
      for (let b of entry.sent.image ?? []) {
        let eid = b.entity.eid
        if (entry.state === 'refused') {
          issues.set(
            eid,
            entry.refusal?.message ?? 'The store refused this edit.',
          )
          continue
        }
        issues.delete(eid)
        let rows = byEid.get(eid) ?? []
        rows.push(b)
        byEid.set(eid, rows)
      }
    }
    opts.changed()
    for (let fn of listeners) fn()
  }
  let loaded = () => {
    kept = queue?.pending() ?? []
    for (let entry of kept) preparing.delete(entry.key)
    notify()
  }
  let boot = () =>
    starting ??= opts.identity(true).then(async (person) => {
      if (closed) throw new Error('Write outbox is closed')
      queue = durableOutbox({
        scope: `${opts.scope}:${person ?? 'anonymous'}`,
        timer: (fn, ms) => opts.clock.after(ms, fn),
        cancelTimer: (cancel) => (cancel as () => void)(),
        waitForRetry: (payload) => !!payload.image,
        accepted: ({ sent }, receipt) => {
          if (sent.image) opts.accepted(sent.image, receipt)
        },
        send: async (key, { entities }) => {
          if (closed) throw new Error('Write outbox is closed')
          if (!opts.checksOwner?.() && await opts.identity() !== person) {
            throw new Error(
              'Write is unsaved: the signed-in person has changed',
            )
          }
          if (closed) throw new Error('Write outbox is closed')
          return opts.send(key, { entities }, person)
        },
      })
      queue.onPending(loaded)
      await queue.ready
      loaded()
    }).catch((error) => {
      starting = undefined
      throw error
    })
  let outbox = {
    get ready() {
      return boot()
    },
    pending: () => structuredClone(pending()),
    syncing: () => pending().some((entry) => entry.state === 'pending'),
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
      if (preparing.get(key)?.state === 'refused') {
        preparing.delete(key)
        notify()
        return
      }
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
  let submit = async (
    entities: Patch[],
    key?: string,
    image?: Bundle[],
  ): Promise<Receipt> => {
    let declared = entities.some((b) => b && comps(b as Bundle).length)
      ? await opts.words()
      : {}
    let batch = split(entities, declared)
    let receipt: Receipt = { ok: true, aliases: {}, bundles: [] }
    if (batch.stored.length || !batch.relay.length) {
      await boot()
      receipt = await queue!.submit({
        entities: batch.stored,
        ...(image ? { image } : {}),
      }, key)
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
  let copies = (input: Patch | Patch[]) =>
    structuredClone(Array.isArray(input) ? input : [input])
  let apply = async (input: Patch | Patch[], { key }: { key?: string } = {}) =>
    await submit(copies(input), key)
  let edit = (
    input: Patch | Patch[],
    { show }: { show?: Patch[] } = {},
  ): Edit => {
    let key = `outbox:${mint()}`
    let entities = copies(input)
    let image = imageOf(show ? copies(show) : entities, opts.vocab)
    preparing.set(key, { key, sent: { entities, image }, state: 'pending' })
    notify()
    let confirmed = submit(entities, key, image).then((receipt) => {
      if (preparing.delete(key)) notify()
      return receipt
    }, (error) => {
      let entry = preparing.get(key)
      if (entry) {
        entry.state = 'refused'
        entry.refusal = { name: error.name, message: error.message }
        notify()
      }
      throw error
    })
    void confirmed.catch(() => {})
    return { key, bundles: structuredClone(image), confirmed }
  }
  return {
    apply,
    edit,
    images: () => byEid,
    issue: (eid) => issues.get(eid),
    outbox,
  }
}
