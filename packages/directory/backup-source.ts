// One private fleet source: take the directory cut first; enumerate from its
// bytes, not from current slugs, a serving copy or the namespace's history.
import type { Source, SourceEntry } from '@yaks/backup'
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
  /** Enable only after verifying all storage commits change the bookmark. */
  bookmarks?: boolean
  /** Apply external erasures before asking a child for bytes or a revision. */
  exclude?: (address: StoreAddress) => boolean | Promise<boolean>
  /** Each RPC, including errors or a refused copy. */
  requested?: (address: StoreAddress, ask: BackupAsk) => void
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
  closing: () => void = () => {},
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
          closing()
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
    let key = `${
      address.kind == 'operator' ? 'Builder' : 'Store'
    }:${address.handle}`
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

/** A binding is the authority. This source has no routes, schedules or
 * credentials, and can be composed only by a host that holds both namespaces. */
export let storeBackup = (
  namespaces: { STORE: Namespace; BUILDER: Namespace },
  options: StoreBackup,
): Source => {
  let open: Open = (address, ask) =>
    fail(address, async () => {
      let ns = address.kind == 'operator'
        ? namespaces.BUILDER
        : namespaces.STORE
      let stub = stubOf(ns, address.handle, options.at) as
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
  return {
    id: options.id,
    compatibility: 'yaks-store-v1',
    entries: entries(open, options),
  }
}

export { GIT_STORE }
