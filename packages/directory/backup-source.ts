// One private fleet source: take the directory cut first; enumerate from its
// bytes, not from current slugs, a serving copy or the namespace's history.
import type { Source, SourceEntry } from '@yaks/backup'
import type { Checkpoints, PagedSource } from '@yaks/backup/paged-types'
import { type BackupAsk, BOOKMARK_HEADER } from '@yaks/durable-object/backup'
import { type Namespace, stubOf } from '@yaks/durable-object/door'
import { snapshotReader } from '@yaks/durable-object/snapshot'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { GIT_STORE } from '@yaks/store/door'
import {
  inventoryLast,
  inventoryReading,
  type StoreAddress,
} from './backup-inventory.ts'

export type { StoreAddress } from './backup-inventory.ts'

export type StoreBackup = {
  /** A source identity scoped to these namespaces, not to their current Worker. */
  id: string
  directory: string
  git?: string
  at?: string
  /** Resolve a logical handle to the name bound by this deployment. */
  name?: (address: StoreAddress) => string
  /** Enable only after verifying all storage commits change the bookmark. */
  bookmarks?: boolean
  /** Apply external erasures before asking a child for bytes or a revision. */
  exclude?: (address: StoreAddress) => boolean | Promise<boolean>
  /** Each RPC, including errors or a refused copy. */
  requested?: (address: StoreAddress, ask: BackupAsk) => void
  /** Addresses a paged copy plans per page; bounds the work per page. */
  pageSize?: number
}

export class StoreNotCopied extends Error {
  override name = 'StoreNotCopied'
  constructor(public address: StoreAddress, cause: unknown) {
    super(
      `${address.kind} ${address.handle}: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
      { cause },
    )
  }
}

type Open = (address: StoreAddress, ask: BackupAsk) => Promise<Response>

let fail = <T>(address: StoreAddress, open: () => Promise<T>) =>
  open().catch((error) => {
    throw new StoreNotCopied(address, error)
  })

let flowing = (
  address: StoreAddress,
  body: ReadableStream<Uint8Array>,
  closing: () => void | Promise<void> = () => {},
  inspect?: (chunk: Uint8Array) => void,
): ReadableStream<Uint8Array> => {
  let read = body.getReader()
  return new ReadableStream({
    pull: (to) =>
      fail(address, async () => {
        try {
          let next = await read.read()
          if (!next.done) {
            inspect?.(next.value)
            return to.enqueue(next.value)
          }
          await closing()
          to.close()
        } catch (error) {
          await read.cancel().catch(() => {})
          throw error
        }
      }),
    cancel: (reason) => read.cancel(reason),
  }, { highWaterMark: 0 })
}

let nameOf = ({ kind, handle, space, app, visit }: StoreAddress) =>
  `store/${kind}/${visit ?? app ?? space ?? handle}`

let keyOf = ({ kind, handle }: StoreAddress) =>
  `${kind == 'operator' ? 'Builder' : 'Store'}:${handle}`

// The Git store is every space's history, which a restore needs whole to take
// erased apps out, so a night without it is tried again, not made.
let spared = ({ kind }: StoreAddress) => kind == 'git' ? undefined : reasonOf

/** The plain reason one store could not be copied. Undefined for any other
 * failure, which the caller must propagate. */
let reasonOf = (error: unknown): string | undefined => {
  if (!(error instanceof StoreNotCopied)) return undefined
  let cause = error.cause
  return cause instanceof Error ? cause.message : String(cause)
}

let entry = async (
  open: Open,
  address: StoreAddress,
  bookmarks?: boolean,
): Promise<SourceEntry> => {
  let physical = (b: string | null) =>
    b ? JSON.stringify([address.handle, b]) : undefined
  let copied: string | undefined
  let revision = bookmarks
    ? physical(
      (await open(address, { op: 'bookmark', bookmarks })).headers.get(
        BOOKMARK_HEADER,
      ),
    )
    : undefined
  return {
    name: nameOf(address),
    metadata: address,
    compression: 'gzip',
    revision,
    copiedRevision: () => copied,
    unavailable: spared(address),
    async open() {
      let response = await open(address, { op: 'copy', bookmarks })
      let reader = snapshotReader(), ended = false, mark: string | undefined
      return flowing(address, response.body!, () => {
        reader.close()
        if (!ended) throw new Error('store snapshot has no closing line')
        copied = physical(mark ?? null)
      }, (chunk) => {
        for (let line of reader.read(chunk)) {
          if (ended) throw new Error('store snapshot has data after its end')
          if ('end' in line) {
            mark = line.revision
            ended = true
          }
        }
      })
    },
  }
}

let entries = async function* (
  open: Open,
  options: StoreBackup,
): AsyncGenerator<SourceEntry> {
  let dir: StoreAddress = { kind: 'directory', handle: options.directory }
  let cut: StoreAddress[] | undefined
  yield {
    name: `store/directory/${PLATFORM_STORE}`,
    metadata: dir,
    compression: 'gzip',
    async open() {
      let response = await open(dir, { op: 'copy', tablesLast: inventoryLast })
      let reader = snapshotReader(), inventory = inventoryReading()
      return flowing(dir, response.body!, () => {
        reader.close()
        cut = inventory.addresses()
      }, (chunk) => {
        for (let line of reader.read(chunk)) inventory.read(line)
      })
    },
  }
  if (!cut) throw new StoreNotCopied(dir, 'directory stream was not consumed')
  let seen = new Map<string, StoreAddress>([[`Store:${dir.handle}`, dir]])
  if (options.git) cut.push({ kind: 'git', handle: options.git })
  for (let address of cut) {
    if (await options.exclude?.(address)) continue
    let key = keyOf(address)
    let prior = seen.get(key)
    if (prior) {
      // An adopted visit is no independent store; two unrelated owners of one
      // physical handle would make erasure/restore ambiguous, not a good cut.
      if (
        prior.kind == 'directory' && address.kind == 'app' &&
        address.handle == PLATFORM_STORE
      ) continue
      throw new StoreNotCopied(
        address,
        'more than one address names this store',
      )
    }
    seen.set(key, address)
    yield await entry(open, address, options.bookmarks)
  }
}

let opener = (
  namespaces: { STORE: Namespace; BUILDER: Namespace },
  options: StoreBackup,
): Open =>
(address, ask) =>
  fail(address, async () => {
    let ns = address.kind == 'operator' ? namespaces.BUILDER : namespaces.STORE
    let stub = stubOf(
      ns,
      options.name?.(address) ?? address.handle,
      options.at,
    ) as
      & ReturnType<typeof stubOf>
      & {
        backupStorage(ask: BackupAsk): Promise<Response>
      }
    options.requested?.(address, ask)
    let r = await stub.backupStorage(ask)
    if (!r.ok) {
      let problem = await r.json() as { refused?: string }
      throw new Error(
        problem.refused ?? `backup binding answered ${r.status}`,
      )
    }
    if (ask.op == 'copy' && !r.body) {
      throw new Error('backup binding has no stream')
    }
    return r
  })

/** A binding is the authority. This source has no routes, schedules or
 * credentials, and can be composed only by a host that holds both namespaces. */
export let storeBackup = (
  namespaces: { STORE: Namespace; BUILDER: Namespace },
  options: StoreBackup,
): Source => ({
  id: options.id,
  compatibility: 'yaks-store-v1',
  entries: entries(opener(namespaces, options), options),
})

// Paged copy. The first page is the directory entry alone: its stream is the
// cut, and the consumer opens it before asking for the next page. The cut is
// kept in the night's checkpoints, so each later page reads only its slice.

let CUT = 'directory-cut'

/** Which addresses of a cut are copied, skipped, or refused. Duplicate
 * detection runs over the whole cut, not the page, so every page plans the
 * same way. */
type Planned = { address: StoreAddress; skip?: true; error?: StoreNotCopied }
let planCut = (cut: StoreAddress[], dir: StoreAddress): Planned[] => {
  let seen = new Map<string, StoreAddress>([[keyOf(dir), dir]])
  return cut.map((address) => {
    let key = keyOf(address)
    let prior = seen.get(key)
    if (!prior) {
      seen.set(key, address)
      return { address }
    }
    if (
      prior.kind == 'directory' && address.kind == 'app' &&
      address.handle == PLATFORM_STORE
    ) return { address, skip: true }
    return {
      address,
      error: new StoreNotCopied(
        address,
        'more than one address names this store',
      ),
    }
  })
}

/** A store that could not be prepared: its open throws the reason, so the
 * caller records it and keeps the other stores. */
let deferred = (address: StoreAddress, error: unknown): SourceEntry => ({
  name: nameOf(address),
  metadata: address,
  compression: 'gzip',
  open: () => Promise.reject(error),
  unavailable: spared(address),
})

let prepared = async (
  open: Open,
  address: StoreAddress,
  bookmarks?: boolean,
): Promise<SourceEntry> => {
  try {
    return await entry(open, address, bookmarks)
  } catch (error) {
    return deferred(address, error)
  }
}

/** The directory copy propagates its failures: no unavailable(), so the
 * caller fails the night. Its stream's end stores the cut for later pages. */
let directoryEntry = (
  open: Open,
  options: StoreBackup,
  work: Checkpoints,
): SourceEntry => {
  let dir: StoreAddress = { kind: 'directory', handle: options.directory }
  return {
    name: `store/directory/${PLATFORM_STORE}`,
    metadata: dir,
    compression: 'gzip',
    async open() {
      let response = await open(dir, { op: 'copy', tablesLast: inventoryLast })
      let reader = snapshotReader(), inventory = inventoryReading()
      return flowing(dir, response.body!, async () => {
        reader.close()
        let cut = inventory.addresses()
        if (options.git) cut.push({ kind: 'git', handle: options.git })
        await work.put(CUT, cut)
      }, (chunk) => {
        for (let line of reader.read(chunk)) inventory.read(line)
      })
    },
  }
}

/** The same stores as storeBackup, a page of at most `pageSize` addresses at
 * a time. The directory's and Git's failures propagate; a tenant's failure is
 * an entry whose unavailable() gives its reason. */
export let pagedStoreBackup = (
  namespaces: { STORE: Namespace; BUILDER: Namespace },
  options: StoreBackup,
): PagedSource => {
  let open = opener(namespaces, options)
  let dir: StoreAddress = { kind: 'directory', handle: options.directory }
  let size = options.pageSize ?? 50
  return {
    id: options.id,
    compatibility: 'yaks-store-v1',
    async page(cursor: string | undefined, work: Checkpoints) {
      if (cursor === undefined) {
        return { entries: [directoryEntry(open, options, work)], next: '0' }
      }
      let cut = await work.get<StoreAddress[]>(CUT)
      if (!cut) {
        throw new StoreNotCopied(dir, 'directory stream was not consumed')
      }
      let planned = planCut(cut, dir)
      let i = Number(cursor)
      if (!Number.isInteger(i) || i < 0) {
        throw new Error('backup cursor is not one this source wrote')
      }
      let entries: SourceEntry[] = []
      let taken = 0
      for (; i < planned.length && taken < size; i++) {
        let p = planned[i]!
        taken++
        if (p.skip) continue
        if (await options.exclude?.(p.address)) continue
        entries.push(
          p.error
            ? deferred(p.address, p.error)
            : await prepared(open, p.address, options.bookmarks),
        )
      }
      return { entries, next: i < planned.length ? String(i) : undefined }
    },
  }
}

export { GIT_STORE }
