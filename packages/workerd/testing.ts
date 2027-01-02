// Shared test fixtures (not part of the published package — see deno.json).
// These tests cannot run inside a Worker, so the two Cloudflare features this
// package uses are replaced with stand-ins: a `WebSocketPair` installed on the
// global object, and a Durable Object namespace that is a Map of stubs. The
// graph under them is a bookshop kept in memory, so nothing here needs a
// database or anything defined outside this file.

import type { Frame, Socket } from '@yaks/api'
import { type Graph, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import type { Namespace, Stub } from './stub.ts'
import type { Limiter } from './rate.ts'
import { digest } from '@yaks/graph/sha256'
import { contentType } from 'mime-types'

let doc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    doc: {
      component: true,
      type: 'object',
      kind: true,
      properties: { title: { type: 'string' }, body: { type: 'string' } },
    },
    book: {
      component: true,
      type: 'object',
      kind: true,
      before: ['doc'],
      properties: {
        price: { type: 'number' },
        status: { type: 'string', enum: ['draft', 'shelved', 'sold'] },
      },
    },
    created: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
  },
}

/** The bookshop vocabulary these tests read and write against. */
export let shop: Vocab = loadVocab(doc)

/** A graph over a fresh in-memory store. */
export let shopGraph = (): Graph => graph({ storage: ram(shop), vocab: shop })

/** A request against the test host, from a path. */
export let req = (path: string, init: RequestInit = {}): Request =>
  new Request(`https://shop.test${path}`, init)

/** A `POST /apply` request carrying bundles as its JSON body. */
export let post = (path: string, body: unknown): Request =>
  req(path, { method: 'POST', body: JSON.stringify(body) })

/** One half of a stand-in pair: it records the frames sent to it, `emit` fires
 * the events a live socket would fire, and `accepted` reports whether the
 * server accepted its half. */
export type Half = Socket & {
  /** the frames sent to this half, parsed */
  sent: Frame[]
  /** whether `accept()` has been called on it */
  accepted: boolean
  /** the code this half was closed with, once it has been */
  closed?: number
  /** close this half, as the runtime's own half does */
  close: (code?: number, reason?: string) => void
  /** start handling frames, as the runtime's own half does */
  accept: () => void
  /** fire an event at the listeners something registered; a close takes its
   * code and reason as `data` */
  emit: (type: string, data?: unknown) => void
  /** the frames sent since the last call, clearing them */
  taken: () => Frame[]
  /** what a hibernatable socket keeps across hibernation, as the runtime's does */
  serializeAttachment: (value: unknown) => void
  deserializeAttachment: () => unknown
}

let half = (): Half => {
  let at: Record<string, ((event: Event & { data?: unknown }) => void)[]> = {}
  let sent: Frame[] = []
  let attachment: unknown = null
  return {
    readyState: 1,
    accepted: false,
    sent,
    accept() {
      this.accepted = true
    },
    close(code = 1005) {
      this.closed = code
    },
    send: (data) => {
      sent.push(JSON.parse(data))
    },
    addEventListener: (type, listener) => {
      ;(at[type] ??= []).push(listener)
    },
    emit: (type, data) => {
      let event = type == 'message'
        ? new MessageEvent('message', { data })
        : type == 'close'
        ? new CloseEvent('close', data as CloseEventInit | undefined)
        : new Event(type)
      for (let l of at[type] ?? []) l(event)
    },
    taken: () => sent.splice(0, sent.length),
    serializeAttachment: (value) => {
      attachment = structuredClone(value)
    },
    deserializeAttachment: () => attachment,
  }
}

/** Every pair created since the stand-in was installed, newest last. */
export let made: Pair[] = []

/** The stand-in `WebSocketPair`. A class, because that is what the runtime
 * provides: two halves on one object, client first, created with `new`. */
export class Pair {
  /** the half handed back to the client on the 101 */
  0: Half
  /** the half the Worker keeps */
  1: Half
  constructor() {
    this[0] = half()
    this[1] = half()
    made.push(this)
  }
}

/** Put {@link Pair} on the global object where the adapter looks for it, and
 * return the function that removes it again. */
export let installPair = (): () => void => {
  made.length = 0
  Reflect.set(globalThis, 'WebSocketPair', Pair)
  return () => {
    Reflect.deleteProperty(globalThis, 'WebSocketPair')
  }
}

/** A Durable Object namespace that is a Map: one stub per name, each recording
 * the requests forwarded to it. */
export let namespace = (
  answer: (name: string, request: Request) => Response = () =>
    new Response('ok'),
): Namespace & { seen: { name: string; request: Request }[] } => {
  let seen: { name: string; request: Request }[] = []
  let stubs = new Map<string, Stub>()
  return {
    seen,
    idFromName: (name) => name,
    get: (id) => {
      let name = String(id)
      let stub = stubs.get(name)
      if (!stub) {
        stub = {
          fetch: (request) => {
            seen.push({ name, request })
            return Promise.resolve(answer(name, request))
          },
        }
        stubs.set(name, stub)
      }
      return stub
    },
  }
}

/**
 * A KV namespace in a Map, in the shape a Worker and its OAuth provider ask
 * of one: a value read back as
 * text or as JSON, a key that lapses at its `expirationTtl`, and a listing
 * by prefix that comes back in one page.
 */
export let kv = (now = () => Date.now()) => {
  let held = new Map<string, string>()
  let until = new Map<string, number>()
  let live = (k: string) => {
    if ((until.get(k) ?? Infinity) > now()) return held.get(k) ?? null
    held.delete(k)
    until.delete(k)
    return null
  }
  type As = 'text' | 'json' | { type?: 'text' | 'json' }
  return {
    held,
    get: (k: string, as?: As) => {
      let v = live(k)
      let json = as == 'json' || typeof as == 'object' && as.type == 'json'
      return Promise.resolve(json && v != null ? JSON.parse(v) : v)
    },
    put: (k: string, v: string, o: { expirationTtl?: number } = {}) => {
      held.set(k, v)
      if (o.expirationTtl) until.set(k, now() + o.expirationTtl * 1000)
      else until.delete(k)
      return Promise.resolve()
    },
    delete: (k: string) => (held.delete(k), Promise.resolve()),
    list: ({ prefix = '' }: { prefix?: string }) =>
      Promise.resolve({
        keys: [...held.keys()].filter((k) => k.startsWith(prefix) && live(k))
          .map((name) => ({ name })),
        list_complete: true,
      }),
  }
}

/**
 * Workers static assets over supplied bytes (wrangler.toml `[assets]`), with the
 * binding's default html handling: `/x` answers x.html and `/x/` answers
 * x/index.html, a page asked for by its file name moves to its address with a
 * 307, and a missing asset gets a 404.
 */
export let assets = (
  read: (
    path: string,
  ) =>
    | Uint8Array<ArrayBuffer>
    | null
    | Promise<Uint8Array<ArrayBuffer> | null>,
) => {
  // As the runtime's binding answers: an ETag of the bytes, and a 304 to a
  // request already holding them.
  let file = async (
    path: string,
    bytes: Uint8Array<ArrayBuffer>,
    asked?: string | null,
  ) => {
    let etag = `"${(await digest(bytes)).slice(0, 32)}"`
    let headers = {
      'content-type': contentType(path.slice(path.lastIndexOf('.'))) ||
        'application/octet-stream',
      'cache-control': 'public, max-age=0, must-revalidate',
      etag,
    }
    return asked == etag
      ? new Response(null, { status: 304, headers })
      : new Response(bytes, { headers })
  }
  return {
    fetch: async (req: Request) => {
      let url = new URL(req.url)
      let path: string
      try {
        path = decodeURIComponent(url.pathname)
      } catch {
        return new Response(null, { status: 404 })
      }
      let moved = (to: string) =>
        new Response(null, {
          status: 307,
          headers: { location: to + url.search },
        })
      let page = /(\/index)?\.html$/.exec(path)
      if (page && await read(path)) {
        return moved(page[1] ? path.slice(0, -10) : path.slice(0, -5))
      }
      if (path.endsWith('/')) {
        let index = await read(`${path}index.html`)
        return index
          ? file('.html', index)
          : new Response(null, { status: 404 })
      }
      let asked = req.headers.get('if-none-match')
      let bytes = await read(path)
      if (bytes) return file(path, bytes, asked)
      let html = await read(`${path}.html`)
      if (html) return file('.html', html, asked)
      if (await read(`${path}/index.html`)) return moved(`${path}/`)
      return new Response(null, { status: 404 })
    },
  }
}

/**
 * A rate limiting binding ({@link Limiter}): `limit` calls per key in each
 * `period` seconds, each key's windows fixed and counted from its first call.
 * Miniflare counts them from the epoch; counted from a key's first call, a
 * burst sent from a key of its own lands in one window whenever it is sent,
 * so a test never waits on the clock for a window with time left in it.
 */
export let limiter = (limit: number, period: number): Limiter => {
  let first = new Map<string, number>()
  let seen = new Map<string, number>()
  return {
    limit: ({ key }) => {
      let now = Date.now()
      if (!first.has(key)) first.set(key, now)
      let at = `${Math.floor((now - first.get(key)!) / 1000 / period)} ${key}`
      seen.set(at, (seen.get(at) ?? 0) + 1)
      return Promise.resolve({ success: seen.get(at)! <= limit })
    },
  }
}
