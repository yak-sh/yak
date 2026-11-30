/**
 * A client for an app whose store owns query evaluation. It shares the sync
 * transport with the replicated client and opens a socket only for live data
 * or peer writes. App routes supply identity, vocabulary and the HTTP wire.
 * @module
 */
import type { Bundle, Eid, Reduced } from '@yaks/graph'
import { comps } from '@yaks/graph/bundle'
import { type Clock, type Resolvers, resolvers, system } from '@yaks/fp'
import { browserPage, sayTab } from '@yaks/notify/tab'
import {
  type Frame,
  pacer,
  saying,
  type Wire,
  wire,
  type WireOpts,
} from '@yaks/sync'
import type { Vocab } from '@yaks/vocab'
import { type Answer, answer, reducedOf } from './remote-answer.ts'
import { edited, type EditPlanner, type EditQuery } from './remote-edit.ts'
import { writes, type Writing } from './remote-writes.ts'
import type { Watch } from './watch.ts'
export type { Edit } from './remote-writes.ts'

type Snapshot = Bundle[] | Reduced
type Listener = (rows: Bundle[]) => void
type Stop = (() => void) & { ready: Promise<Snapshot> }
type OpenWatch = Watch & { first: Promise<Snapshot> }

export type RemoteOpts =
  & Pick<WireOpts, 'url' | 'connect' | 'fetch' | 'decode'>
  & Pick<Writing, 'identity' | 'send' | 'checksOwner' | 'words' | 'vocab'>
  & {
    readOnce: (query: string) => Promise<Snapshot>
    line?: (query: string) => string
    present?: (frame: Frame) => Frame
    editPlanner?: () => Promise<EditPlanner>
    pacing: Pick<Vocab, 'comp'>
    clock?: Clock
    report?: (error: unknown) => void
  }

export type Remote = Omit<ReturnType<typeof writes>, 'images'> & {
  /** Prepare local query evaluation alongside the editor's first reads. */
  prepareEdits: () => Promise<void> | undefined
  /** Open a live query, shared by all readers of the same line. */
  watch: (query?: string) => Watch
  /** Read the store once, for a snapshot operation. */
  readOnce: (query?: string) => Promise<Snapshot>
  /** Draw the current answer and every later answer until stopped. */
  subscribe: (query: string, draw: (value: Snapshot) => void) => Stop
  /** Reopen after the app's address is assigned a different store. */
  reopen: () => void
  close: () => void
}

type Entry = {
  id: string
  answer: Answer
  value: Bundle[]
  reduced?: Reduced
  refused?: string
  ready: boolean
  heard: boolean
  first: Resolvers<Snapshot>
  line: string
  edit?: EditQuery | null
  listeners: Set<Listener>
  readers: number
}

export let remote = (opts: RemoteOpts): Remote => {
  let clock = opts.clock ?? system
  let timer = (fn: () => void, ms: number) => clock.after(ms, fn)
  let report = opts.report ?? ((error) =>
    queueMicrotask(() => {
      throw error
    }))
  let said = saying()
  let byQuery = new Map<string, Entry>()
  let byId = new Map<string, Entry>()
  let handles = new Set<() => void>()
  let socket: Wire | undefined
  let pace: (bundles: Bundle[]) => void
  let unsay: (() => void) | undefined
  let closed = false
  let serial = 0
  let planner: EditPlanner | undefined
  let preparing: Promise<void> | undefined
  let prepare = () =>
    preparing ??= opts.editPlanner?.().then((compile) => {
      planner = compile
      changed()
    }).catch((error) => {
      preparing = undefined
      report(error)
    })
  let plan = (entry: Entry) => {
    if (!planner || entry.edit !== undefined) return entry.edit ?? undefined
    try {
      return entry.edit = planner(entry.line)
    } catch {
      // A store can know query features or vocabulary the page does not.
      entry.edit = null
    }
  }
  let draw = (entry: Entry, force = false) => {
    let pending = images()
    let base = entry.answer.rows()
    let next = entry.reduced
      ? []
      : pending.size
      ? edited(base, pending, plan(entry))
      : base
    if (
      !force && next.length === entry.value.length &&
      next.every((row, i) => row === entry.value[i])
    ) return
    entry.value = next
    for (let fn of entry.listeners) fn(next)
  }
  let changed = () => {
    if (images().size) void prepare()
    for (let entry of byQuery.values()) draw(entry)
  }
  let publish = (entry: Entry, reduced?: Reduced) => {
    entry.ready = true
    entry.refused = undefined
    entry.reduced = reduced
    draw(entry, true)
    entry.first.resolve(reduced ?? entry.value)
  }

  let stopSocket = () => {
    unsay?.()
    unsay = undefined
    socket?.close()
    socket = undefined
  }
  let idle = () => {
    if (!byQuery.size && !said.held().length) stopSocket()
  }
  let land = (frame: Frame) => {
    let entry = byId.get(frame.id)
    if (!entry) return
    entry.heard = true
    if (frame.refused) {
      let error = new Error(frame.refused.message ?? frame.refused.error)
      entry.ready = false
      entry.refused = error.message
      entry.first.reject(error)
      for (let fn of entry.listeners) fn(entry.value)
      return
    }
    let shown = opts.present?.(frame) ?? frame
    said.heard(frame.relay ?? [])
    entry.answer.land(shown, said.held())
    publish(entry, reducedOf(shown))
  }
  let pending = (id: string) => {
    let entry = byId.get(id)
    if (!entry?.ready) return
    entry.ready = false
    for (let fn of entry.listeners) fn(entry.value)
  }
  let open = () => {
    if (socket) return socket
    let made = wire({
      url: opts.url,
      connect: opts.connect,
      fetch: opts.fetch,
      decode: opts.decode,
      timer: opts.clock ? timer : undefined,
      time: opts.clock ? () => clock.now() : undefined,
      land,
      pending,
      report,
      again: said.again,
      resay: () => {
        let held = said.held().flatMap((b) => {
          let own = comps(b).filter(([name, patch]) =>
            patch != null && opts.vocab.def(name)?.durable == 'connection'
          )
          return own.length
            ? [{ entity: b.entity, ...Object.fromEntries(own) }]
            : []
        })
        made.relay(held)
      },
    })
    socket = made
    pace = pacer(opts.pacing, (bundles) => {
      if (socket === made) made.relay(bundles)
    }, timer)
    let page = browserPage()
    if (page) unsay = sayTab(page, made.tab)
    return made
  }
  let relay = (bundles: Bundle[]) => {
    let w = open()
    w.open()
    let connected = w.connected()
    said.wrote(bundles, connected)
    if (connected) pace(bundles)
    for (let entry of byQuery.values()) {
      if (entry.answer.relay(bundles)) draw(entry)
    }
    idle()
  }
  let { apply, edit, images, issue, outbox } = writes({
    ...opts,
    scope: opts.url,
    clock,
    relay,
    changed,
    accepted: (_image, receipt) => {
      let rows = new Map<Eid, Bundle[]>()
      for (let { $alias: _alias, ...row } of receipt.bundles) {
        rows.set(row.entity.eid, [row])
      }
      for (let entry of byQuery.values()) {
        if (entry.reduced) continue
        let base = entry.answer.stored()
        let next = edited(base, rows, plan(entry))
        if (next !== base) entry.answer.committed(next)
      }
    },
  })
  let readOnce = (query = '') => opts.readOnce(query)

  let watch = (query = ''): OpenWatch => {
    if (closed) throw new Error('client is closed')
    let entry = byQuery.get(query)
    if (!entry) {
      let made: Entry = {
        id: 's' + ++serial,
        answer: answer(),
        value: [],
        ready: false,
        heard: false,
        first: resolvers<Snapshot>(),
        line: opts.line?.(query) ?? query,
        listeners: new Set(),
        readers: 0,
      }
      entry = made
      void made.first.promise.catch(() => {})
      byQuery.set(query, made)
      byId.set(made.id, made)
      let w = open()
      try {
        w.subscribe(made.line, made.id)
      } catch (error) {
        byQuery.delete(query)
        byId.delete(made.id)
        w.unsubscribe(made.id)
        idle()
        throw error
      }
      // The HTTP result can draw before the socket handshake. A frame that
      // has already arrived always wins, even if the HTTP request began first.
      if (!w.connected()) {
        let waiting = () => byId.has(made.id) && !made.heard
        void readOnce(query).then(
          (value) => {
            if (!waiting()) return
            if (Array.isArray(value)) {
              made.answer.land(
                { id: made.id, reset: true, bundles: value },
                [],
              )
            }
            publish(made, Array.isArray(value) ? undefined : value)
          },
          (error) => {
            if (
              !waiting() || !error?.status || error.status >= 500 ||
              [408, 429].includes(error.status)
            ) return
            made.refused = error.message
            made.first.reject(error)
            for (let fn of made.listeners) fn(made.value)
          },
        ).catch(report)
      }
      if (images().size) draw(made)
    }
    let own = entry
    own.readers++
    let listeners = new Set<Listener>()
    let close = () => {
      if (!handles.delete(close)) return
      for (let fn of listeners) own.listeners.delete(fn)
      listeners.clear()
      if (--own.readers) return
      byQuery.delete(query)
      byId.delete(own.id)
      socket?.unsubscribe(own.id)
      idle()
    }
    handles.add(close)
    return {
      query,
      first: own.first.promise,
      get value() {
        return own.value
      },
      get ready() {
        return own.ready
      },
      get reduced() {
        return own.reduced
      },
      get refused() {
        return own.refused
      },
      subscribe: (fn) => {
        if (!handles.has(close)) return () => {}
        let listener: Listener = (rows) => fn(rows)
        listeners.add(listener)
        own.listeners.add(listener)
        return () => {
          listeners.delete(listener)
          own.listeners.delete(listener)
        }
      },
      close,
    }
  }
  let subscribe = (query: string, draw: (value: Snapshot) => void): Stop => {
    let watching = watch(query)
    let shown = false
    let update = () => {
      if (!shown && !watching.ready && !watching.value.length) return
      shown = true
      draw(watching.reduced ?? watching.value)
    }
    watching.subscribe(update)
    update()
    return Object.assign(watching.close, { ready: watching.first })
  }
  return {
    watch,
    readOnce,
    subscribe,
    apply,
    edit,
    issue,
    prepareEdits: prepare,
    outbox,
    reopen: () => socket?.reopen(),
    close: () => {
      closed = true
      for (let close of handles) close()
      stopSocket()
      outbox.close()
    },
  }
}

export { type FileMetadata, metadata } from './file-metadata.ts'
