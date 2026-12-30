import { type Ask, type Uploaded, uploading } from '@yaks/blob/browser'
import { type Clock, same, system } from '@yaks/fp'
import { type Eid, mint } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { caught } from './caught.ts'
import { type Client, replica } from './replica.ts'
import { uploadDisk } from './upload-idb.ts'
import {
  missingFile,
  missingUpload,
  showUpload,
  type UploadBundle,
  type UploadRow,
  uploadWords,
  type Wait,
} from './upload-rows.ts'
import { type UploadStore, uploadStore } from './upload-store.ts'
import type { Watch } from './watch.ts'

export {
  type UploadBundle,
  uploadedBytes,
  uploadProgress,
  uploadWords,
} from './upload-rows.ts'
export { unsent } from './upload-idb.ts'
export type { Uploaded } from '@yaks/blob/browser'

/** A graph watch with the upload components already typed. */
export type UploadWatch = Pick<Watch, 'close'> & {
  readonly value: UploadBundle[]
  subscribe: (fn: (rows: UploadBundle[]) => void) => () => void
}

/** A file from a picker or a dropped directory entry with its relative path. */
export type UploadInput = File | { file: File; path: string }

/** A group of uploads to one app, with a local graph watch. */
export type UploadQueue = {
  readonly ready: Promise<void>
  readonly online: boolean
  watch: () => UploadWatch
  /** Local bytes of a pending upload. A receipt replaces them on success. */
  file: (eid: Eid) => Promise<Blob | undefined>
  add: (files: Iterable<UploadInput> | ArrayLike<UploadInput>) => Promise<Eid[]>
  retry: (eid: Eid) => Promise<void>
  cancel: (eid: Eid) => Promise<void>
  close: () => void
}

type NetworkError = {
  outcome?: string
  code?: string
  status?: number
  retry?: { after?: number }
}
type QueueChange = Eid[] | { result: UploadRow } | { cancelled: Eid }

let transient = (error: unknown) => {
  let status = (error as NetworkError | null)?.status
  return error instanceof TypeError || status != null &&
      ((status >= 500 && status != 501) || [408, 425, 429].includes(status))
}

let stopping = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) return reject(signal.reason)
    signal.addEventListener('abort', () => reject(signal.reason), {
      once: true,
    })
  })

// A space out of room takes the file once its owner makes room: it is kept
// and asked again every five minutes, saying why it waits.
let full = (error: unknown) =>
  (error as NetworkError | null)?.code == 'space_full' ||
  error instanceof Error && error.name == 'space_full'
let FULL = 5 * 60_000

// Only the door refusing a file fails it. Anything else that went wrong (a
// receipt that did not add up, parts the bucket kept losing, this browser's
// storage) is tried again, so a photo is never left behind by a fault that
// may pass.
let refused = (error: unknown) =>
  (error as NetworkError | null)?.outcome == 'refused' ||
  (error as NetworkError | null)?.status != null && !transient(error)

let message = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)) ||
  'The file could not be uploaded'

let noSpace = () =>
  new Error(
    'These files won’t fit in browser storage. Free up space or let queued uploads finish, then retry.',
  )

/** Effects and scope of a queue. Use a separate scope for each app and owner. */
export type UploadOptions = {
  scope: string | ((signal: AbortSignal) => Promise<string>)
  ask: (
    path: Parameters<Ask>[0],
    init: Parameters<Ask>[1],
    eid?: Eid,
    file?: UploadRow['upload'],
  ) => ReturnType<Ask>
  /** Send small files whole when the host accepts only file bodies (default: parts). */
  parts?: boolean
  /** Supply the app's store after resolving the queue's scope. */
  store?: () => UploadStore | undefined
  /** Keep receipts across reloads until cancel removes them from the form.
   * The browser still drops the file bytes on receipt. */
  keepReceipts?: boolean
  indexedDB?: IDBFactory
  clock?: Clock
  events?: EventTarget
  online?: () => boolean
  locks?: Pick<LockManager, 'request'>
  storage?: Partial<Pick<StorageManager, 'estimate' | 'persist'>>
  report?: (error: unknown) => void
  /** Open the channel tabs share a queue's changes on; none keeps them apart.
   * A page opens a BroadcastChannel. */
  broadcast?: (name: string) => BroadcastChannel | undefined
  /** Whether the page is in front of the person (a page's document). */
  visible?: () => boolean
}

/** The graph for a queue, with the upload vocabulary available to its watches. */
export let uploadReplica = (page?: Client): Client => {
  let box = page ?? replica(loadVocab(uploadWords), [], {
    vault: false,
    wireVault: false,
    provenance: false,
  })
  if (
    page && !page.vocab.docs.some((doc) => same(doc, uploadWords)) &&
    !page.extend(
      loadVocab([...page.vocab.docs, uploadWords], page.vocab.keywords),
    )
  ) {
    throw new Error('These upload components disagree with the page vocabulary')
  }

  return box
}

/** Build a queue with the host's replica assembly. */
export let withUploads = (
  open: typeof uploadReplica,
): (opts: UploadOptions, page?: Client) => UploadQueue =>
(opts, page) => uploadQueue(opts, open(page), !page)

/** Add resumable uploads to a page client. The upload door writes each attachment. */
export let uploads: ReturnType<typeof withUploads> =
  /* @__PURE__ */ withUploads(
    uploadReplica,
  )

/** Put an upload queue on a graph that already speaks the upload vocabulary. */
export let uploadQueue = (
  opts: UploadOptions,
  box: Client,
  ownsGraph = false,
): UploadQueue => {
  let time = opts.clock ?? system
  let events = opts.events ?? globalThis
  let online = opts.online ?? (() => globalThis.navigator?.onLine !== false)
  let visible = opts.visible ??
    (() => globalThis.document?.visibilityState != 'hidden')
  let walled = globalThis.origin == 'null'
  let locks = opts.locks ?? (walled ? undefined : globalThis.navigator?.locks)
  let report = opts.report ??
    ((error: unknown) => caught(error, 'upload queue'))
  let storage = opts.storage ??
    (walled ? undefined : globalThis.navigator?.storage)
  let broadcast = opts.broadcast ??
    ((name: string) =>
      globalThis.document && globalThis.BroadcastChannel
        ? new BroadcastChannel(name)
        : undefined)
  let estimate = async () => await storage?.estimate?.()
  let checkSpace = async (bytes: number) => {
    let { quota, usage } = await estimate().catch(report) ?? {}
    if (quota != null && usage != null && bytes > Math.max(0, quota - usage)) {
      throw noSpace()
    }
  }
  let life = new AbortController()
  let stopped = life.signal
  let disk: ReturnType<typeof uploadDisk>
  let saved: ReturnType<typeof uploadStore> | undefined
  let scope: string
  let active = new Map<Eid, AbortController>()
  let cancelling = new Set<Eid>()
  let retries = new Map<Eid, () => void>()
  let attempts = new Map<Eid, number>()
  let parallel = 3
  let initialized = false
  let source = box.watch('.upload&*', { remote: false })
  let mine = () =>
    (source.value as UploadBundle[]).filter((b) => b.upload.queue == scope)
  let channel: BroadcastChannel | undefined
  let listeners = new Set<(rows: UploadBundle[]) => void>()
  let notify = () => {
    if (!listeners.size) return
    let rows = mine()
    for (let fn of listeners) fn(rows)
  }
  let off = source.subscribe(notify)

  let publish = (
    rows: UploadRow[],
    phase?: 'sending' | 'waiting',
    wait?: Wait,
  ) => box.graph.apply(rows.map((row) => showUpload(row, phase, wait)))

  let resetRetry = (eid: Eid) => {
    retries.get(eid)?.()
    retries.delete(eid)
    attempts.delete(eid)
  }
  let remove = async (eid: Eid) => {
    resetRetry(eid)
    await box.graph.apply([{ entity: { eid }, $delete: true }])
    active.get(eid)?.abort()
  }

  let changed = async (
    eid: Eid,
    edit: (row: UploadRow) => UploadRow,
    phase?: 'sending' | 'waiting',
  ) => {
    let row = await disk.change(eid, edit)
    if (!row || stopped.aborted) return
    await publish([row], phase)
    channel?.postMessage(row.upload_result ? { result: row } : [eid])
  }

  let finish = (
    row: UploadRow,
    { eid: blob, ...result }: Uploaded,
  ): UploadRow => ({
    ...row,
    hash: undefined,
    upload_failed: undefined,
    upload_result: { blob, ...result },
  })

  let missing = async (eid: Eid) => {
    let row = mine().find((row) => row.entity.eid == eid)
    if (stopped.aborted || !row || row.upload_result) return
    await box.graph.apply([{
      entity: { eid },
      upload_failed: missingFile(row.upload.path),
      upload_sending: null,
      upload_waiting: null,
    }])
  }

  // A file's row in this person's pending list, written before its bytes
  // go: a batch chosen together is written at once, and a file waits for its
  // batch's write. A refused batch committed nothing. Let each file register
  // separately on its own turn so one refusal cannot fail another file.
  let registering = new Map<Eid, Promise<boolean>>()
  let register = (rows: UploadRow[]) => {
    if (!saved) return Promise.resolve(true)
    let batch = (async () => {
      try {
        await saved.add(rows)
      } catch (error) {
        if (rows.length > 1 && refused(error)) return false
        throw error
      }
      await Promise.all(
        rows.map(({ eid }) =>
          disk.change(eid, (row) => ({ ...row, registered: true }))
        ),
      )
      return true
    })()
    for (let { eid } of rows) registering.set(eid, batch)
    let done = () => {
      for (let { eid } of rows) {
        if (registering.get(eid) == batch) registering.delete(eid)
      }
    }
    batch.then(done, done)
    return batch
  }

  let transfer = async (eid: Eid, signal: AbortSignal) => {
    signal.throwIfAborted()
    let row = await disk.read(eid)
    if (!row) return await missing(eid)
    if (row.upload_result || row.upload_failed) {
      if (!stopped.aborted) await publish([row])
      return
    }
    let file = await disk.file(eid)
    if (!file) {
      await changed(eid, missingUpload)
      return
    }
    // The write may wait on the connection as long as it takes; this file's
    // turn (and its lock) ends when it is stopped.
    if (!row.registered) {
      signal.throwIfAborted()
      let batch = registering.get(eid)
      let stop = stopping(signal)
      if (!batch || !await Promise.race([batch, stop])) {
        signal.throwIfAborted()
        await Promise.race([register([row]), stop])
      }
    }
    signal.throwIfAborted()
    await publish([row], 'sending')
    let send = uploading((path, init) =>
      opts.ask(path, init, saved ? eid : undefined, row.upload)
    )
    let result = await send(file, {
      name: row.upload.name,
      signal,
      lanes: 1,
      parts: opts.parts ?? true,
      patience: 2 ** Math.min(4, attempts.get(eid) ?? 0),
      clock: time,
      hash: row.hash,
      prepared: async (hash) => {
        await disk.change(eid, (row) => ({ ...row, hash }))
      },
      progress: (size, sent) =>
        changed(eid, (row) => ({
          ...row,
          upload_parts: { size, sent },
        }), 'sending'),
    })
    await changed(eid, (row) => finish(row, result))
    attempts.delete(eid)
  }

  let retryIn = (eid: Eid, error: unknown) => {
    let count = (attempts.get(eid) ?? 0) + 1
    attempts.set(eid, count)
    let delay = (error as NetworkError | null)?.retry?.after ??
      (full(error)
        ? FULL
        : Math.min(30_000, 1000 * 2 ** Math.min(5, count - 1)))
    retries.set(
      eid,
      time.after(delay, () => {
        retries.delete(eid)
        pump()
      }),
    )
  }

  let waiting = async (eid: Eid, error: unknown, signal: AbortSignal) => {
    if (stopped.aborted) return
    // Its pending row is gone: cancelled on another page or device, which
    // takes the file off this one too. A file whose row was never written
    // is not taken off; its row is written when it is next sent.
    let gone = (error as NetworkError | null)?.code == 'pending_upload_gone'
    if (
      !signal.aborted && saved && gone && (await disk.read(eid))?.registered
    ) {
      await disk.remove(eid)
      await remove(eid)
      channel?.postMessage({ cancelled: eid })
      return
    }
    if (
      !online() || signal.aborted || gone || full(error) || !refused(error)
    ) {
      if (
        !signal.aborted && !transient(error) && !full(error) &&
        !(error as NetworkError)?.code &&
        !attempts.get(eid)
      ) report(error)
      if (online() && !signal.aborted) retryIn(eid, error)
      let row = await disk.read(eid)
      if (row && !stopped.aborted) {
        await publish(
          [row],
          online() && !signal.aborted ? 'waiting' : undefined,
          full(error)
            ? { reason: message(error) }
            : (error as NetworkError | null)?.status == 429
            ? { reason: 'The upload service is busy.' }
            : {},
        )
      }
      return
    }
    await changed(
      eid,
      (row) => ({ ...row, upload_failed: { reason: message(error) } }),
    )
    if ((await disk.read(eid))?.registered) {
      await saved?.failed(eid, { reason: message(error) })
    }
  }

  let run = async (eid: Eid, controller: AbortController) => {
    let signal = controller.signal
    let attempt = () =>
      transfer(eid, signal).catch((error) => waiting(eid, error, signal))
    if (!locks) return await attempt()
    await locks.request('yaks:uploads:' + JSON.stringify([scope, eid]), {
      signal,
    }, attempt)
      .catch((error) => {
        if (!signal.aborted) throw error
      })
  }

  function pump() {
    if (!initialized || stopped.aborted || !online()) return
    for (let row of mine()) {
      if (active.size >= parallel) return
      let eid = row.entity.eid
      if (
        row.upload_result || row.upload_failed || active.has(eid) ||
        retries.has(eid) || cancelling.has(eid) || unsure.has(eid)
      ) continue
      let controller = new AbortController()
      active.set(eid, controller)
      void run(eid, controller).catch((error) => {
        report(error)
        if (!stopped.aborted && !controller.signal.aborted) retryIn(eid, error)
      }).finally(() => {
        active.delete(eid)
        pump()
      })
    }
  }

  let pause = () => {
    for (let run of active.values()) run.abort()
    notify()
  }
  let resume = () => {
    for (let cancel of retries.values()) cancel()
    retries.clear()
    notify()
    pump()
  }
  // A phone that was locked, or a tab put away, comes back with its requests
  // likely dead and its retries waiting out their backoff: every upload
  // starts again at once, from the parts the door already holds.
  let hidden: number | undefined
  let seen = () => {
    if (!visible()) return void (hidden ??= time.now())
    let away = hidden != null && time.now() - hidden >= 10_000
    hidden = undefined
    if (away) pause()
    resume()
  }
  events.addEventListener?.('offline', pause)
  events.addEventListener?.('online', resume)
  events.addEventListener?.('visibilitychange', seen)
  events.addEventListener?.('pageshow', seen)

  let start = async () => {
    let identify = opts.scope
    scope = typeof identify == 'string' ? identify : await identify(stopped)
    stopped.throwIfAborted()
    disk = uploadDisk(scope, opts.indexedDB, opts.keepReceipts)
    let store = opts.store?.()
    saved = store && uploadStore(store)
    let rows = await disk.list()
    stopped.throwIfAborted()
    // Browser tabs may look at the same queue. Only metadata crosses tabs.
    channel = broadcast('yaks:upload-queue:' + scope)
    if (channel) {
      let update = async (data: QueueChange) => {
        if (stopped.aborted) return
        if ('cancelled' in data) return await remove(data.cancelled)
        if ('result' in data) return await publish([data.result])
        let rows = await Promise.all(data.map((eid) => disk.read(eid)))
        if (stopped.aborted) return
        await publish(
          rows.filter((row): row is UploadRow =>
            !!row && (!active.has(row.eid) || !!row.upload_result)
          ),
        )
        pump()
      }
      channel.onmessage = ({ data }: MessageEvent<QueueChange>) =>
        void update(data).catch(report)
    }
    await publish(rows)
    initialized = true
    if (saved) {
      for (let row of rows) {
        if (row.registered && !row.upload_result) unsure.add(row.eid)
      }
      void reconcile(saved, rows)
    }
    pump()
  }

  // A file the store's pending list already has waits for that list to be
  // read, since another page may have finished it: a file chosen with no
  // connection goes at once.
  let unsure = new Set<Eid>()
  let settled = () => {
    unsure.clear()
    pump()
  }

  // What this person's pending list in the store says of the files this
  // browser held when the queue opened: a file finished or failed on another
  // page, one cancelled elsewhere, one chosen on another device. Read after
  // the queue opens, so a page with no connection still takes photos, and
  // read again while it cannot be.
  let reconcile = async (
    saved: ReturnType<typeof uploadStore>,
    rows: UploadRow[],
  ) => {
    try {
      let remote = new Map(
        (await saved.list(scope)).map((row) => [row.eid, row]),
      )
      let completed = await saved.completed(
        rows.filter((row) =>
          row.registered && !row.upload_result && !remote.has(row.eid)
        ),
      )
      let shown: UploadRow[] = []
      for (let row of rows) {
        let record = remote.get(row.eid)
        let result = completed.get(row.eid)
        remote.delete(row.eid)
        if (record && !row.upload_result) {
          let next = await disk.change(row.eid, (cached) => ({
            ...cached,
            registered: true,
            upload_failed: cached.upload_failed?.missing
              ? cached.upload_failed
              : record.upload_failed,
          }))
          if (next && !active.has(row.eid)) shown.push(next)
        } else if (result) {
          shown.push(
            await disk.change(row.eid, (cached) => finish(cached, result)) ??
              finish(row, result),
          )
        } else if (row.registered && !row.upload_result) {
          await disk.remove(row.eid)
          await remove(row.eid)
        }
      }
      if (stopped.aborted) return
      await publish([...shown, ...Array.from(remote.values(), missingUpload)])
      settled()
    } catch (error) {
      if (stopped.aborted) return
      if (!transient(error)) {
        report(error)
        return settled()
      }
      later = time.after(30_000, () => void reconcile(saved, rows))
    }
  }
  let later: (() => void) | undefined
  let starting: Promise<void> | undefined
  let ready = () =>
    starting ??= start().catch((error) => {
      channel?.close()
      channel = undefined
      disk?.close()
      starting = undefined
      throw error
    })
  void ready().catch((error) => {
    if (!stopped.aborted) report(error)
  })

  return {
    get ready() {
      return ready()
    },
    get online() {
      return online()
    },
    file: async (eid) => {
      await ready()
      stopped.throwIfAborted()
      return disk.file(eid)
    },
    watch: () => {
      let hearing = new Set<(rows: UploadBundle[]) => void>()
      let closed = false
      return {
        get value() {
          return mine()
        },
        subscribe: (fn) => {
          if (closed || stopped.aborted) return () => {}
          let listener = (rows: UploadBundle[]) => fn(rows)
          hearing.add(listener)
          listeners.add(listener)
          return () => {
            hearing.delete(listener)
            listeners.delete(listener)
          }
        },
        close: () => {
          closed = true
          for (let listener of hearing) listeners.delete(listener)
          hearing.clear()
        },
      }
    },
    add: async (files) => {
      let entries = Array.from(files, (entry) => {
        let file = 'file' in entry ? entry.file : entry
        return {
          file,
          row: {
            eid: mint(),
            upload: {
              name: file.name,
              path: ('file' in entry ? entry.path : file.webkitRelativePath) ||
                file.name,
              bytes: file.size,
              mime: file.type,
            },
          },
        }
      })
      if (!entries.length) return []
      await ready()
      stopped.throwIfAborted()
      let bytes = entries.reduce((sum, { file }) => sum + file.size, 0)
      await checkSpace(bytes)
      stopped.throwIfAborted()
      let at = new Date(time.now()).toISOString()
      let missing = mine().filter((row) => row.upload_failed?.missing)
      let batch = await Promise.all(entries.map(async ({ file, row }) => {
        let match = missing.findIndex(({ upload }) =>
          upload.path == row.upload.path && upload.bytes == file.size
        )
        let [again] = match < 0 ? [] : missing.splice(match, 1)
        let cached = again && await disk.read(again.entity.eid)
        return {
          file,
          row: again
            ? {
              eid: again.entity.eid,
              upload: again.upload,
              registered: cached ? cached.registered : saved && true as const,
            }
            : { ...row, upload: { ...row.upload, queue: scope, at } },
        }
      }))
      await disk.add(batch).catch((error) => {
        if (error?.name == 'QuotaExceededError') throw noSpace()
        throw error
      })
      // The browser may clear a site's storage it was never asked to keep
      // (Safari after seven days unvisited), and with it a photo a guest
      // queued and left before it was sent.
      void storage?.persist?.().catch(report)
      let ids = batch.map(({ row }) => row.eid)
      let rows = batch.map(({ row }) => row)
      // The pending rows are written as the files wait to go: a page with
      // no connection still takes its photos, and a refusal is said on each
      // file as it is sent (`waiting`).
      let unsaved = rows.filter((row) => !row.registered)
      if (saved && unsaved.length) void register(unsaved).catch(() => {})
      if (!stopped.aborted) {
        await publish(rows)
        channel?.postMessage(ids)
        pump()
      }
      return ids
    },
    retry: async (eid) => {
      await ready()
      stopped.throwIfAborted()
      resetRetry(eid)
      let row = await disk.read(eid)
      if (row?.registered) await saved?.failed(eid, null)
      await changed(
        eid,
        (row) =>
          row.upload_failed?.missing
            ? row
            : { ...row, upload_failed: undefined },
      )
      pump()
    },
    cancel: async (eid) => {
      await ready()
      stopped.throwIfAborted()
      let row = mine().find((row) => row.entity.eid == eid)
      if (!row || cancelling.has(eid)) return
      if (row.upload_result && !opts.keepReceipts) return
      cancelling.add(eid)
      active.get(eid)?.abort()
      try {
        if (!row.upload_result) await saved?.cancel(eid)
        let removed = await disk.remove(eid, opts.keepReceipts)
        if (removed || row.upload_failed?.missing) {
          channel?.postMessage({ cancelled: eid })
          if (!stopped.aborted) await remove(eid)
        }
      } finally {
        cancelling.delete(eid)
        pump()
      }
    },
    close: () => {
      life.abort()
      later?.()
      pause()
      for (let cancel of retries.values()) cancel()
      retries.clear()
      off()
      listeners.clear()
      source.close()
      if (ownsGraph) box.close()
      channel?.close()
      channel = undefined
      disk?.close()
      events.removeEventListener?.('offline', pause)
      events.removeEventListener?.('online', resume)
      events.removeEventListener?.('visibilitychange', seen)
      events.removeEventListener?.('pageshow', seen)
    },
  }
}
