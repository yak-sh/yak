// The eid filter of the app a store holds (./eid-keeper.ts), over the store
// object that keeps it: its plan and record in the store's memory, its bytes in
// the bucket, and each publication told to the directory (./eid-filter.ts). A
// read across a reach asks this store only for an eid it may hold.
import { patient } from '@yaks/blob'
import type { Bucket } from '@yaks/blob/object'
import type { Door } from '@yaks/durable-object/door'
import { type Clock, sleep, within } from '@yaks/fp'
import type { Driver } from '@yaks/sql'
import { added, eids as everyEid } from '@yaks/sqlite/meta'
import { apart } from '@yaks/workerd/hops'
import { EIDS_WAIT, tell } from './eid-filter.ts'
import { keeper } from './eid-keeper.ts'

/** What a store object lends its eid filter. */
export type StoreEidsHost = {
  /** whether this is an open app store whose bucket and directory are bound */
  able: () => boolean
  /** whether its rows are being put back, or it sleeps in the trash */
  paused: () => boolean
  sql: () => Driver
  read: (key: 'app' | 'name' | 'copied' | 'eids' | 'eids-remake') =>
    | string
    | null
  write: (key: 'eids' | 'eids-remake', value: string) => void
  bucket: () => Pick<Bucket, 'put' | 'delete'>
  directory: () => Door
  /** rings the store's alarm at an instant */
  arm: (at: number) => Promise<void>
  clock: () => Clock
  /** keeps the object running until work ends */
  keep: (work: Promise<unknown>) => void
  report: (error: unknown, request: string) => void
}

/** One store's eid filter. */
export type StoreEids = {
  /** whether this store keeps a filter: only the store an app's row names,
   * and not while its rows are being put back as they were */
  keeps: () => boolean
  /** when a filter whose making was cut off is to be made again: its plan
   * outlives the instance, and its alarm may not */
  owed: () => number | null
  /** follows an answer or a run that may have written. What fails is reported,
   * and fails neither the answer nor the socket's handler it follows */
  after: (wrote: boolean, remake?: boolean) => Promise<void>
  /** makes the filter again when the alarm rings, answering the next instant
   * owed */
  work: () => Promise<number | null>
  /** tells the directory no filter, before the store's rows are put back */
  forgot: () => Promise<void>
}

/** The eid filter of the store `host` lends. */
export let storeEids = (host: StoreEidsHost): StoreEids => {
  let pause = (ms: number) => sleep(ms, undefined, host.clock())
  let planned = (): { at: number; failures: number } | null =>
    JSON.parse(host.read('eids-remake') ?? 'null')
  let kept = keeper({
    added: () => added(host.sql()),
    eids: () => everyEid(host.sql()),
    kept: () => JSON.parse(host.read('eids') ?? 'null'),
    keep: (k) => host.write('eids', JSON.stringify(k)),
    pending: planned,
    plan: (work) => host.write('eids-remake', JSON.stringify(work)),
    arm: host.arm,
    put: async (key, bytes) =>
      void await patient(() => host.bucket().put(key, bytes), pause),
    drop: async (key) =>
      void await patient(() => host.bucket().delete(key), pause),
    tell: (filter) =>
      tell(host.directory(), host.read('app')!, host.read('name')!, filter),
    wait: (heard) => within(heard, EIDS_WAIT),
    now: () => host.clock().now(),
    sleep: pause,
    // Behind the answer, and so no request's round trips (@yaks/workerd/hops).
    behind: (work) => host.keep(apart(work)),
    report: host.report,
  })
  let keeps = () =>
    host.able() && !!host.read('app') &&
    !(host.read('name') ?? '').startsWith('preview/') &&
    !host.read('copied') && !host.paused()
  return {
    keeps,
    owed: () => keeps() ? planned()?.at ?? null : null,
    after: async (wrote, remake = true) => {
      try {
        if (keeps()) await kept.after(wrote, remake)
      } catch (error) {
        host.report(error, 'eid filter')
      }
    },
    work: kept.work,
    forgot: kept.forgot,
  }
}
