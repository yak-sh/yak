// The byte store that is a bucket: one object per address, in an S3-shaped
// object store. It is the store for content that outgrows the database —
// images, attachments, anything measured in megabytes — and for a deployment
// where the database is small and the content is not.
//
// The bucket is passed in as an argument and its type is structural: the
// methods this package calls, and nothing else. Cloudflare's `R2Bucket`
// satisfies it as it stands (conform.ts type-checks that against the runtime's
// own types), and so does any wrapper offering the same — which is why this
// package depends on no cloud SDK and still runs inside one.
//
// Two stores are built on it. `objectBlobs` is content-addressed: the object's
// key is its address, so a write is idempotent and a stored object can never
// be the wrong one for its key, and it needs only `head`, `get` and `put`, and
// `delete` to let go of a stream staged until its address was known.
// `bucketObjects` is keyed by name, the way a host keeps an app's files: the
// caller chooses the key, and it also deletes and lists, since files are
// replaced and swept where content-addressed bytes are not.

import { type Clock, hedge, sleep, system } from '@yaks/fp'
import {
  type Discard,
  discardNow,
  publishing,
  streaming,
} from './object-put.ts'
import type { Multipart } from './parts.ts'
import type { Blobs } from './store.ts'
import { hashing, type Put, type Staged, type Streamed } from './stream.ts'

/**
 * The bucket these stores call, keyed by string. Cloudflare R2's `R2Bucket` is
 * one of these; so is any object store wrapped to match.
 */
export type Bucket = {
  /** whether an object exists under this key (its metadata, or null) */
  head: (key: string) => Promise<{ size: number; etag: string } | null>
  /** the object under this key, or null */
  get: (
    key: string,
    options?: { range: { offset: number; length: number } },
  ) => Promise<
    {
      size: number
      etag: string
      body: ReadableStream<Uint8Array>
      arrayBuffer: () => Promise<ArrayBuffer>
    } | null
  >
  /** write an object under this key; a stream must be of a known length,
   * which {@link bucketObjects} gives it */
  put: (
    key: string,
    value: ArrayBuffer | ArrayBufferView | string | ReadableStream<Uint8Array>,
    options?: { onlyIf: Headers },
  ) => Promise<unknown>
  /** remove the object under this key, or under each of these keys: at most
   * {@link DELETES} of them in one call */
  delete: (keys: string | string[]) => Promise<unknown>
  /** one page of the objects whose keys start with `prefix`, each with the
   * moment it landed and its size in bytes; `cursor` continues a truncated
   * page */
  list: (
    opts: {
      prefix: string
      cursor?: string
      limit?: number
      startAfter?: string
    },
  ) => Promise<{
    objects: { key: string; uploaded: Date; size: number }[]
    truncated: boolean
    cursor?: string
  }>
}

/** The most keys one bucket delete takes: R2's own limit. */
export let DELETES = 1000

// R2's answers that say "not now" rather than "no", each of which its error
// codes page says to retry: an internal error (10001), the service unavailable
// (10043), and too many requests at once for one key or prefix (10058).
let BUSY = [10001, 10043, 10058]

/** R2's code, whether carried as a property or in the Workers binding's message. */
export let bucketCode = (e: unknown): number | undefined => {
  let { code, message } = Object(e)
  if (code != null && Number.isFinite(Number(code))) return Number(code)
  let match = typeof message == 'string' ? /\((\d+)\)\s*$/.exec(message) : null
  return match ? Number(match[1]) : undefined
}

/** Whether the bucket failed on its own side, including the Workers binding
 * which carries R2's code in its message rather than on the Error. */
export let busy = (e: unknown): boolean => {
  let { status, statusCode, message, retryable } = Object(e)
  let http = Number(status ?? statusCode)
  return BUSY.includes(bucketCode(e) ?? 0) ||
    retryable === true && message === 'Network connection lost.' ||
    // workerd's fallback when R2's HTTP error has no CF-R2-Error header, for
    // any verb (`put: Unspecified error (0)`): R2 failed without saying why.
    // Every call sent through `patient` can be sent again: a put of the same
    // bytes, a numbered part, a read.
    typeof message == 'string' &&
      /^\w+: Unspecified error \(0\)$/.test(message) ||
    http >= 500 && http < 600 ||
    typeof message == 'string' &&
      /\b(?:HTTP|status(?: code)?)[: =]+5\d\d\b/i.test(message)
}

// R2's answer to a key it cannot name (over 1,024 bytes, say): no object was
// ever kept there, so a read of one finds nothing rather than failing.
let INVALID_NAME = 10020

/** Nothing, where the key is one the bucket cannot name. */
let unnamed = <T>(e: unknown, none: T): T => {
  if (bucketCode(e) == INVALID_NAME) return none
  throw e
}

/** A bucket that kept failing on its own side through every attempt. */
export class BucketUnavailable extends Error {
  override name = 'BucketUnavailable'
  constructor(cause: unknown) {
    super(
      typeof Object(cause).message == 'string'
        ? Object(cause).message
        : String(cause),
      { cause },
    )
  }
}

/**
 * A bucket call, sent again while the bucket answers that it is busy: a burst
 * of uploads to one space is enough for R2 to refuse some of them, and R2's
 * internal error (10001) can last a few seconds. Each wait
 * doubles from `wait` milliseconds, jittered so calls that collided once do not
 * collide again, and after `tries` throws {@link BucketUnavailable} with the
 * last answer as its cause: by default about six seconds of waiting, since a
 * file that opens late is better than one that fails. Other failures are
 * thrown at once. `pause` spends each wait, a timer unless the caller brings
 * its own. Every call the stores below make to a bucket goes through it; a
 * stream is read once, so a put of one is sent again only by a caller that
 * can open its source again (`staging`).
 *
 * ```ts
 * import { patient } from '@yaks/blob'
 * import { equal } from '@yaks/testing'
 *
 * let calls = 0, waits: number[] = []
 * let list = () =>
 *   ++calls < 3 ? Promise.reject({ code: 10058 }) : Promise.resolve(['a/x'])
 * let pause = (ms: number) => Promise.resolve(void waits.push(ms))
 * equal(await patient(list, pause), ['a/x'])
 * equal(waits.length, 2)
 * ```
 */
export let patient = async <T>(
  call: () => Promise<T>,
  pause: (ms: number) => Promise<void> = sleep,
  tries = 7,
  wait = 100,
): Promise<T> => {
  for (let i = 1;; i++) {
    try {
      return await call()
    } catch (e) {
      if (!busy(e)) throw e
      if (i >= tries) throw new BucketUnavailable(e)
      await pause(wait * 2 ** (i - 1) * (0.5 + Math.random()))
    }
  }
}

/** An object replaced by another writer between opening it and reading its
 * bytes. Its reader holds a stale version: open the key again. */
export class ObjectChanged extends Error {
  override name = 'ObjectChanged'
  constructor(key: string) {
    super(`object at ${key} changed while reading`)
  }
}

/** An object deleted between naming it and reading its bytes. */
export class ObjectGone extends Error {
  override name = 'ObjectGone'
  constructor(key: string) {
    super(`no object at ${key}`)
  }
}

/** A stored object's length and validator, with its body read on demand. */
export type Opened = {
  size: number
  version: string
  read: (
    range?: { from: number; to: number },
  ) => Promise<ReadableStream<Uint8Array>>
}

/** Bytes in hand, opened the way a stored object is. */
export let openedOf = (bytes: Uint8Array, version = ''): Opened => ({
  size: bytes.length,
  version,
  read: ({ from, to } = { from: 0, to: bytes.length - 1 }) =>
    Promise.resolve(
      new Blob([bytes.slice(from, to + 1)]).stream() as ReadableStream<
        Uint8Array
      >,
    ),
})

/** The object at `sha` in `store`, to read as it streams, or whole where the
 * store holds its bytes so. */
export let openedIn = async (
  store: Pick<Blobs, 'open' | 'get'>,
  sha: string,
): Promise<Opened | null> => {
  if (store.open) return await store.open(sha)
  let bytes = await store.get(sha)
  return bytes ? openedOf(bytes) : null
}

/** View a bounded span of an opened object as a file in its own right. */
export let sliceOf = (
  object: Opened | null | undefined,
  offset: number,
  size: number,
  version: string,
): Opened | null => {
  if (
    !object || !Number.isSafeInteger(offset) || offset < 0 ||
    !Number.isSafeInteger(size) || size < 1 || size > object.size - offset
  ) return null
  return {
    size,
    version,
    read: ({ from, to } = { from: 0, to: size - 1 }) =>
      object.read({ from: offset + from, to: offset + to }),
  }
}

export type Loaded = { bytes: Uint8Array<ArrayBuffer>; version: string }

type Pause = (ms: number) => Promise<void>

/** How long a whole read waits before asking the bucket a second time. */
export let HEDGE = 1000

/** The connections a Worker's request holds at once. A read past them waits
 * for one to end, so a read asked again then only joins the same queue. */
export let CONNECTIONS = 6

/** The whole reads one piece of work has sent and not yet had answered. */
export type Flight = { open: number }

/** Load a whole object, replaying a failed read from the start and asking
 * again beside one still unanswered after {@link HEDGE}, once `flight` leaves
 * a connection to ask on: a read queued behind {@link CONNECTIONS} others is
 * no stall, and asking again for each doubled a burst of 340 (bug a3aabb6b).
 * A body can fail after GET has answered, so the read stays inside the
 * retry. */
export let loadObject = (
  bucket: Pick<Bucket, 'get'>,
  key: string,
  pause: Pause = sleep,
  time: Clock = system,
  flight: Flight = { open: 0 },
): Promise<Loaded | null> =>
  patient(
    () =>
      hedge(
        async (): Promise<Loaded | null> => {
          flight.open++
          try {
            let object = await bucket.get(key)
            return object
              ? {
                bytes: new Uint8Array(await object.arrayBuffer()),
                version: object.etag.replace(/^"|"$/g, ''),
              }
              : null
          } finally {
            flight.open--
          }
        },
        HEDGE,
        time,
        () => flight.open < CONNECTIONS,
      ),
    pause,
  ).catch((e) => unnamed(e, null))

// A stream can fail after GET answered. Resume at the first byte not yet
// delivered, and require the same validator so two versions never mix. Read
// its first chunk before answering, while a failure can still become HTTP 500.
export let reading = async (
  bucket: Pick<Bucket, 'get'>,
  key: string,
  head: { size: number; etag: string },
  range: { from: number; to: number } | undefined,
  pause: Pause,
  initial?: ReadableStreamDefaultReader<Uint8Array>,
): Promise<ReadableStream<Uint8Array>> => {
  let offset = range?.from ?? 0, end = range?.to ?? head.size - 1
  let reader = initial
  let cancelled = false, reason: unknown
  let next = () =>
    patient(
      async () => {
        if (cancelled) return { done: true, value: undefined } as const
        try {
          if (!reader) {
            let object = await bucket.get(
              key,
              range || offset
                ? { range: { offset, length: end - offset + 1 } }
                : undefined,
            )
            if (cancelled) {
              await object?.body.cancel(reason)
              return { done: true, value: undefined } as const
            }
            if (!object) throw new ObjectGone(key)
            if (object.etag != head.etag) {
              await object.body.cancel().catch(() => {})
              throw new ObjectChanged(key)
            }
            reader = object.body.getReader()
          }
          return await reader.read()
        } catch (error) {
          await reader?.cancel().catch(() => {})
          reader = undefined
          throw error
        }
      },
      pause,
    )
  let first = await next()
  let send = (
    controller: ReadableStreamDefaultController<Uint8Array>,
    chunk: ReadableStreamReadResult<Uint8Array>,
  ) => {
    if (cancelled) return
    if (chunk.done) return controller.close()
    offset += chunk.value.byteLength
    controller.enqueue(chunk.value)
    if (offset > end) {
      controller.close()
      void reader?.cancel().catch(() => {})
    }
  }
  return new ReadableStream<Uint8Array>({
    start: (controller) => send(controller, first),
    pull: async (controller) => send(controller, await next()),
    cancel: (why) => {
      cancelled = true
      reason = why
      return reader?.cancel(why)
    },
  })
}

/** Open a whole object with a single GET. A first-chunk failure can still
 * fail the response, and an interrupted body resumes at its last byte. */
export let wholeObject = async (
  bucket: Pick<Bucket, 'get'>,
  key: string,
  pause: Pause = sleep,
): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null> => {
  let object = await patient(() => bucket.get(key), pause)
  return object && {
    size: object.size,
    body: await reading(
      bucket,
      key,
      object,
      undefined,
      pause,
      object.body.getReader(),
    ),
  }
}

/** Read an object up to the caller's byte limit. Missing objects return null;
 * objects above the limit return undefined. */
export let smallObject = (
  bucket: Pick<Bucket, 'get'>,
  key: string,
  most: number,
  pause: Pause = sleep,
): Promise<Uint8Array<ArrayBuffer> | null | undefined> =>
  patient(async () => {
    let object = await bucket.get(key)
    if (!object) return null
    if (object.size <= most) return new Uint8Array(await object.arrayBuffer())
    await object.body.cancel()
  }, pause)

let open = async (
  bucket: Pick<Bucket, 'head' | 'get'>,
  key: string,
  pause: Pause,
) => {
  let head = await patient(() => bucket.head(key), pause)
    .catch((e) => unnamed(e, null))
  if (!head) return null
  return {
    size: head.size,
    version: head.etag.replace(/^"|"$/g, ''),
    read: (range?: { from: number; to: number }) =>
      reading(bucket, key, head, range, pause),
  }
}

/**
 * A {@link Blobs} over an object store. `prefix` namespaces the keys, for a
 * bucket that holds more than these objects.
 *
 * ```ts
 * import { objectBlobs } from '@yaks/blob'
 *
 * // in a Worker, where `env.BLOBS` is an R2 binding
 * // let store = objectBlobs(env.BLOBS, 'bodies/')
 * ```
 *
 * Asynchronous, so a graph writing through it applies asynchronously.
 */
export let objectBlobs = (
  bucket: Pick<Bucket, 'head' | 'get' | 'put' | 'delete'> & Partial<Multipart>,
  prefix = '',
  pause: Pause = sleep,
): Blobs => ({
  exact: true,
  has: async (sha) =>
    (await patient(() => bucket.head(prefix + sha), pause)) != null,
  get: async (sha) => {
    let found = await loadObject(bucket, prefix + sha, pause)
    return found?.bytes
  },
  open: (sha) => open(bucket, prefix + sha, pause),
  put: async (sha, bytes) => {
    await patient(() => bucket.put(prefix + sha, bytes), pause)
  },
  ...bucket.createMultipartUpload && bucket.resumeMultipartUpload
    ? {
      publish: (sha, sent, check) =>
        publishing(bucket, pause, discardNow)(prefix + sha, sent, check),
    }
    : {},
  stage: staging(
    {
      put: streaming(bucket, pause, discardNow),
      open: (key) => open(bucket, key, pause),
      has: async (key) =>
        (await patient(() => bucket.head(key), pause)) != null,
      delete: (key) => patient(() => bucket.delete(key), pause).then(() => {}),
    },
    prefix,
    pause,
  ),
})

/**
 * The object at `from`, under `to` as well: whether `to` holds it afterwards,
 * which is no only where nothing is at `from`. A key that already holds an
 * object is left alone, so copying again costs one `has`. A bucket has no
 * copy, so the bytes stream from one key into the put of the other, and are
 * sent again, from a fresh read, while the bucket answers that it is busy.
 *
 * ```ts
 * import { bucketObjects, copied } from '@yaks/blob'
 * import { memoryBucket } from '@yaks/blob/memory'
 * import { assertEquals } from '@std/assert'
 *
 * let objects = bucketObjects(memoryBucket().bucket)
 * await objects.put('a/x', new Uint8Array([1, 2]))
 * assertEquals(await copied(objects, 'a/x', 'b/x'), true)
 * assertEquals(await objects.get('b/x'), new Uint8Array([1, 2]))
 * assertEquals(await copied(objects, 'a/none', 'b/none'), false)
 * ```
 */
export let copied = async (
  objects: Pick<Objects, 'open' | 'has'> & {
    put: (key: string, sent: Streamed) => Promise<void>
  },
  from: string,
  to: string,
  pause: Pause = sleep,
): Promise<boolean> => {
  if (await objects.has(to)) return true
  return await patient(async () => {
    let held = await objects.open(from)
    if (!held) return false
    await objects.put(to, { stream: await held.read(), size: held.size })
    return true
  }, pause)
}

/** Where a stream waits, under a key of its own, until its address is known
 * (`staging`). Whatever is left here was dropped by a process that ended
 * before it could let it go. */
export let STAGING = 'staging/'

/**
 * A content-addressed store's `stage` over a store keyed by name: the stream
 * lands at a key under {@link STAGING}, hashed as it passes, and `keep` moves
 * it to `prefix` and its address. A bucket has no copy, so the move streams
 * the staged object into the put, and is sent again, from a fresh read, while
 * the bucket answers that it is busy.
 */
export let staging = (
  objects: Pick<Objects, 'open' | 'has' | 'delete'> & {
    put: (key: string, sent: Streamed) => Promise<void>
  },
  prefix: string,
  pause: Pause = sleep,
  discard: Discard = discardNow,
) =>
async (sent: Streamed, most = Infinity): Promise<Staged> => {
  let key = `${STAGING}${Date.now()}.${crypto.randomUUID()}`
  let drop = () => discard(() => objects.delete(key))
  let { through, seen } = hashing(sent.size, most)
  try {
    await objects.put(key, {
      stream: sent.stream.pipeThrough(through),
      size: sent.size,
    })
    let { sha, size, head } = await seen
    let read = async () => {
      let held = await objects.open(key)
      if (!held) throw new Error(`no object at ${key}`)
      return await held.read()
    }
    let keep = async () => {
      if (!await copied(objects, key, prefix + sha, pause)) {
        throw new Error(`no object at ${key}`)
      }
    }
    return { sha, size, head, read, keep, drop }
  } catch (e) {
    await drop().catch(() => {})
    throw e
  }
}

/**
 * The {@link Blobs} kept in `objects` under `prefix`, each by its address
 * after it: a host's bucket as the host reaches it, counted or cached,
 * holding one app's files beside every other's.
 *
 * ```ts
 * import { bucketObjects, prefixed } from '@yaks/blob'
 *
 * // in a Worker, where `env.BLOBS` is an R2 binding
 * // let photos = prefixed(bucketObjects(env.BLOBS), 'ada/photos/blobs/')
 * ```
 */
export let prefixed = (
  objects: Objects,
  prefix: string,
  discard?: Discard,
): Blobs => ({
  exact: true,
  has: (sha) => objects.has(prefix + sha),
  get: async (sha) => (await objects.read(prefix + sha)) ?? undefined,
  open: (sha) => objects.open(prefix + sha),
  put: (sha, bytes) => objects.put(prefix + sha, bytes),
  publish: objects.publish &&
    ((sha, sent, check) => objects.publish!(prefix + sha, sent, check)),
  stage: staging(objects, prefix, undefined, discard),
})

/**
 * A byte store keyed by name: the caller chooses each key, where {@link Blobs}
 * derives it from the bytes. It is how a host keeps files that are replaced
 * and swept, an app's pages among them.
 */
export type Objects = {
  /** whether an object is stored under this key */
  has(key: string): Promise<boolean>
  /** store these bytes under this key, replacing what was there: held
   * whole, or streamed ({@link Streamed}) */
  put(key: string, bytes: Put): Promise<void>
  /** Stream bytes to this key, making them visible only after `check` passes. */
  publish?<T>(key: string, sent: Streamed, check: () => Promise<T>): Promise<T>
  /** Store these bytes only while the key holds `version` (a {@link Loaded}'s),
   * or nothing where that is null: whether they were stored. */
  swap(
    key: string,
    bytes: Uint8Array<ArrayBuffer>,
    version: string | null,
  ): Promise<boolean>
  /** the bytes under this key, or null; a miss is one round trip, like a hit,
   * where `has` then `get` is two */
  read(key: string): Promise<Uint8Array<ArrayBuffer> | null>
  /** bytes and their validator in the same object-store read */
  load(key: string): Promise<Loaded | null>
  /** the bytes under a key the caller knows is there; a miss throws */
  get(key: string): Promise<Uint8Array<ArrayBuffer>>
  /** length and validator first, then stream only the bytes the caller needs */
  open(key: string): Promise<Opened | null>
  /** remove the object under this key, or under each of these keys in as few
   * round trips as the bucket allows: a sweep of a thousand objects is one
   * call, not a thousand */
  delete(keys: string | string[]): Promise<void>
  /** every key under a prefix, sorted */
  list(prefix: string): Promise<string[]>
  /** the same keys, each with the moment it landed in epoch milliseconds: a
   * sweep must not delete bytes written a minute ago for a row that has not
   * landed yet. `keep`, when given, is asked of each key as the listing reads
   * it, and only the keys it holds are answered, so a sweep of a few keys
   * under a large prefix never holds the rest. One that cannot skip a key
   * answers it, so a caller checks each key it gets */
  uploaded(
    prefix: string,
    keep?: (key: string, landed: number) => boolean,
  ): Promise<Record<string, number>>
}

/**
 * `objects` with the bytes at each key `fixed` names (one written once and
 * never changed, a content address) read once and shared by every reader of
 * one piece of work, a read under way included, and bytes put there in hand
 * kept too. `seed` is bytes already in hand, by key. Up to `room` bytes are
 * held, and a read past that goes to the store each time; `open` streams
 * from the store what nothing has read whole. Make one per piece of work,
 * never at module scope: it holds reads under way, which another request
 * must not wait on.
 */
export let readOnce = (
  objects: Objects,
  fixed: (key: string) => boolean,
  { seed = new Map(), room = 32 << 20, version = (key) => key }: {
    seed?: ReadonlyMap<string, Uint8Array<ArrayBuffer>>
    room?: number
    /** the validator `open` gives bytes it holds */
    version?: (key: string) => string
  } = {},
): Objects => {
  let held = new Map<string, Promise<Uint8Array<ArrayBuffer> | null>>()
  let size = 0
  let hold = (key: string, bytes: Uint8Array<ArrayBuffer>) => {
    if (held.has(key) || size + bytes.byteLength > room) return
    size += bytes.byteLength
    held.set(key, Promise.resolve(bytes))
  }
  for (let [key, bytes] of seed) hold(key, bytes)
  let read = (key: string) => {
    if (!fixed(key)) return objects.read(key)
    let got = held.get(key)
    if (got) return got
    let reading = objects.read(key)
    held.set(key, reading)
    // What was not there is asked again, and what has no room is let go.
    let drop = () => held.get(key) == reading && held.delete(key)
    reading.then((bytes) => {
      if (!bytes || size + bytes.byteLength > room) return drop()
      size += bytes.byteLength
    }, drop)
    return reading
  }
  return {
    ...objects,
    read,
    get: async (key) => {
      let bytes = await read(key)
      if (!bytes) throw new Error(`no object at ${key}`)
      return bytes
    },
    open: async (key) => {
      let got = fixed(key) && held.get(key)
      let bytes = got && await got
      return bytes ? openedOf(bytes, version(key)) : await objects.open(key)
    },
    put: async (key, bytes) => {
      await objects.put(key, bytes)
      if (fixed(key) && bytes instanceof Uint8Array) {
        hold(key, bytes as Uint8Array<ArrayBuffer>)
      }
    },
  }
}

// One walk of the prefix, every page of it, as key to when the object landed.
// `list` is this with the times dropped, so the two answers can never disagree
// about what is in the bucket. `keep` holds only the keys it says, a page at a
// time, so a caller after a few keys of a large prefix never holds the rest.
let walk = async (
  bucket: Bucket,
  prefix: string,
  pause: Pause,
  keep?: (key: string, landed: number) => boolean,
) => {
  let at: Record<string, number> = {}
  let cursor: string | undefined
  do {
    let page = await patient(
      () => bucket.list({ prefix, cursor }),
      pause,
    )
    for (let o of page.objects) {
      let landed = o.uploaded.getTime()
      if (!keep || keep(o.key, landed)) at[o.key] = landed
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return at
}

/**
 * An {@link Objects} over a bucket, key for key. `scope` names the work a read
 * belongs to, whose connections it shares: a host keeping one store for many
 * requests answers the request, so one cut off mid-read counts against no
 * other. Unset, the store is one piece of work.
 *
 * ```ts
 * import { bucketObjects } from '@yaks/blob'
 *
 * // in a Worker, where `env.BLOBS` is an R2 binding
 * // let files = bucketObjects(env.BLOBS)
 * ```
 */
export let bucketObjects = (
  bucket: Bucket & Partial<Multipart>,
  pause: Pause = sleep,
  discard: Discard = discardNow,
  time: Clock = system,
  scope: () => object | undefined = () => undefined,
): Objects => {
  let whole: Flight = { open: 0 }
  let flights = new WeakMap<object, Flight>()
  let flight = () => {
    let of = scope()
    if (!of) return whole
    let found = flights.get(of) ?? { open: 0 }
    flights.set(of, found)
    return found
  }
  let load = (key: string) => loadObject(bucket, key, pause, time, flight())
  return {
    has: async (key) =>
      (await patient(() => bucket.head(key), pause)
        .catch((e) => unnamed(e, null))) != null,
    put: async (key, bytes) => {
      if (!(bytes instanceof Uint8Array)) {
        return streaming(bucket, pause, discard)(key, bytes)
      }
      await patient(() => bucket.put(key, bytes), pause)
    },
    publish: bucket.createMultipartUpload && bucket.resumeMultipartUpload
      ? publishing(bucket, pause, discard)
      : undefined,
    swap: async (key, bytes, version) => {
      let onlyIf = new Headers(
        version == null
          ? { 'if-none-match': '*' }
          : { 'if-match': `"${version}"` },
      )
      return await patient(() => bucket.put(key, bytes, { onlyIf }), pause) !=
        null
    },
    read: async (key) => (await load(key))?.bytes ?? null,
    load,
    get: async (key) => {
      let object = await load(key)
      if (!object) throw new Error(`no object at ${key}`)
      return object.bytes
    },
    open: (key) => open(bucket, key, pause),
    delete: async (keys) => {
      if (typeof keys == 'string') {
        return void await patient(() => bucket.delete(keys), pause)
      }
      for (let at = 0; at < keys.length; at += DELETES) {
        await patient(
          () => bucket.delete(keys.slice(at, at + DELETES)),
          pause,
        )
      }
    },
    list: async (prefix) =>
      Object.keys(await walk(bucket, prefix, pause)).sort(),
    uploaded: (prefix, keep) => walk(bucket, prefix, pause, keep),
  }
}
