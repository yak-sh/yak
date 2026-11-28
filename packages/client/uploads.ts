import { type Ask, type Uploaded, uploading } from '@yaks/blob/browser'
import { type Clock, same, system } from '@yaks/fp'
import { type Eid, mint } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { type Client, client } from './client.ts'
import { uploadDisk } from './upload-idb.ts'
import {
  missingFile,
  missingUpload,
  showUpload,
  type UploadBundle,
  type UploadRow,
  uploadWords,
} from './upload-rows.ts'
import type { Watch } from './watch.ts'

export { type UploadBundle, uploadedBytes, uploadWords } from './upload-rows.ts'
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
  add: (files: Iterable<UploadInput> | ArrayLike<UploadInput>) => Promise<Eid[]>
  retry: (eid: Eid) => Promise<void>
  cancel: (eid: Eid) => Promise<void>
  close: () => void
}

type NetworkError = { status?: number; retry?: { after?: number } }
type QueueChange = Eid[] | { result: UploadRow } | { cancelled: Eid }

let transient = (error: unknown) => {
  let status = (error as NetworkError | null)?.status
  return error instanceof TypeError || status != null &&
      ((status >= 500 && status != 501) || [408, 425, 429].includes(status))
}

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
  ask: Ask
  indexedDB?: IDBFactory
  clock?: Clock
  events?: EventTarget
  online?: () => boolean
  locks?: Pick<LockManager, 'request'>
  storage?: Partial<Pick<StorageManager, 'estimate'>>
  report?: (error: unknown) => void
}

/** Add resumable uploads to a page client. When a host has no page graph yet,
 * the queue creates one locally. The upload door writes each attachment. */
export let uploads = (
  opts: UploadOptions,
  page?: Client,
): UploadQueue => {
  let box = page ?? client(loadVocab(uploadWords), [], {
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

  let time = opts.clock ?? system
  let events = opts.events ?? globalThis
  let online = opts.online ?? (() => globalThis.navigator?.onLine !== false)
  let locks = opts.locks ?? globalThis.navigator?.locks
  let report = opts.report ?? ((error: unknown) => console.error(error))
  let storage = opts.storage ?? globalThis.navigator?.storage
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
  let scope: string
  let active = new Map<Eid, AbortController>()
  let retries = new Map<Eid, () => void>()
  let attempts = new Map<Eid, number>()
  let parallel = 3
  let initialized = false
  let send = uploading(opts.ask)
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

  let publish = (rows: UploadRow[], phase?: 'sending' | 'waiting') =>
    box.graph.apply(rows.map((row) => showUpload(row, phase)))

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
    signal.throwIfAborted()
    await publish([row], 'sending')
    let result = await send(file, {
      name: row.upload.name,
      signal,
      lanes: 1,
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
      Math.min(30_000, 1000 * 2 ** Math.min(5, count - 1))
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
    if (!online() || signal.aborted || transient(error)) {
      if (online() && !signal.aborted) retryIn(eid, error)
      let row = await disk.read(eid)
      if (row && !stopped.aborted) {
        await publish(
          [row],
          online() && !signal.aborted ? 'waiting' : undefined,
        )
      }
      return
    }
    if ((error as NetworkError | null)?.status == null) report(error)
    await changed(
      eid,
      (row) => ({ ...row, upload_failed: { reason: message(error) } }),
    )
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
        retries.has(eid)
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
  events.addEventListener?.('offline', pause)
  events.addEventListener?.('online', resume)

  let start = async () => {
    let identify = opts.scope
    scope = typeof identify == 'string' ? identify : await identify(stopped)
    stopped.throwIfAborted()
    disk = uploadDisk(scope, opts.indexedDB)
    // Browser tabs may look at the same queue. Only metadata crosses tabs.
    if (globalThis.document && globalThis.BroadcastChannel) {
      channel = new BroadcastChannel('yaks:upload-queue:' + scope)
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
    let rows = await disk.list()
    stopped.throwIfAborted()
    await publish(rows)
    initialized = true
    pump()
  }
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
      let batch = entries.map(({ file, row }) => ({
        file,
        row: { ...row, upload: { ...row.upload, queue: scope, at } },
      }))
      await disk.add(batch).catch((error) => {
        if (error?.name == 'QuotaExceededError') throw noSpace()
        throw error
      })
      let ids = batch.map(({ row }) => row.eid)
      if (!stopped.aborted) {
        channel?.postMessage(ids)
        await publish(batch.map(({ row }) => row))
        pump()
      }
      return ids
    },
    retry: async (eid) => {
      await ready()
      stopped.throwIfAborted()
      resetRetry(eid)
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
      let removed = await disk.remove(eid)
      if (removed) channel?.postMessage({ cancelled: eid })
      if (stopped.aborted) return
      if (
        removed ||
        mine().some((row) =>
          row.entity.eid == eid && row.upload_failed?.missing
        )
      ) await remove(eid)
    },
    close: () => {
      life.abort()
      pause()
      for (let cancel of retries.values()) cancel()
      retries.clear()
      off()
      listeners.clear()
      source.close()
      if (!page) box.close()
      channel?.close()
      disk?.close()
      events.removeEventListener?.('offline', pause)
      events.removeEventListener?.('online', resume)
    },
  }
}
