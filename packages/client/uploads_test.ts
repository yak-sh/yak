import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, ok, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { routes } from '@yaks/blob/routes'
import {
  type Bucket,
  bucketObjects,
  memoryMultipart,
  objectBlobs,
} from '@yaks/blob'
import { artifactDoc } from '@yaks/blob/vocab'
import { IDBFactory } from 'fake-indexeddb'
import { ask as request, done } from './idb-requests.ts'
import { client, WriteRefused } from './mod.ts'
import { uploadDisk } from './upload-idb.ts'
import {
  type UploadBundle,
  uploadedBytes,
  uploadProgress,
  type UploadQueue,
  uploads,
} from './uploads.ts'

// The blob door reads the JPEG dimensions and addresses every photo separately.
let photo = (n: number) =>
  new File(
    [
      new Uint8Array([
        255,
        216,
        255,
        192,
        0,
        17,
        8,
        1,
        224,
        2,
        128,
        n,
        0,
        0,
        255,
        217,
      ]),
    ],
    `photo-${n}.jpg`,
    { type: 'image/jpeg' },
  )

let until = (
  queue: UploadQueue,
  check: (rows: UploadBundle[]) => boolean,
): Promise<UploadBundle[]> => {
  let watch = queue.watch()
  if (check(watch.value)) {
    let rows = watch.value
    watch.close()
    return Promise.resolve(rows)
  }
  return new Promise((resolve) => {
    let off = watch.subscribe((rows) => {
      if (!check(rows)) return
      off()
      watch.close()
      resolve(rows)
    })
  })
}

let complete = (rows: UploadBundle[]) =>
  rows.filter((row) => row.upload_result).length

let disk = () => ({
  indexedDB: new IDBFactory(),
  events: new EventTarget(),
  broadcast: () => undefined,
  report: (error: unknown) => {
    throw error
  },
})

// A bucket in memory, taking uploads in parts as R2 does.
let bucket = (): Bucket => {
  let held = new Map<string, Uint8Array>()
  let now = <T>(v: T) => Promise.resolve(v)
  let body = (bytes: Uint8Array) => new Response(bytes.slice()).body!
  return {
    head: (key) =>
      now(held.has(key) ? { size: held.get(key)!.length, etag: 'v' } : null),
    get: (key) => {
      let bytes = held.get(key)
      return now(
        bytes
          ? {
            size: bytes.length,
            etag: 'v',
            body: body(bytes),
            arrayBuffer: () => now(bytes.slice().buffer),
          }
          : null,
      )
    },
    put: async (key, value) =>
      void held.set(
        key,
        new Uint8Array(await new Response(value as BodyInit).arrayBuffer()),
      ),
    delete: (keys) => now([keys].flat().forEach((key) => held.delete(key))),
    list: ({ prefix }) =>
      now({
        truncated: false,
        objects: [...held].filter(([key]) => key.startsWith(prefix))
          .map(([key, bytes]) => ({
            key,
            size: bytes.length,
            uploaded: new Date(0),
          })),
      }),
  }
}

// The blob door in this process, every route of it: whole, and in parts.
let fixtures = () => {
  let vocab = loadVocab(artifactDoc)
  let server = graph({ vocab, storage: ram(vocab) })
  let held = bucket()
  let table = routes({ graph: server, blobs: objectBlobs(held, 'app/') }, {
    at: '/api/blob/',
    parts: {
      objects: bucketObjects(held),
      bucket: memoryMultipart(held.put),
      prefix: 'app/',
      ledger: 'ledger/',
    },
  })
  return {
    server,
    ask: async (path: string, init: RequestInit) => {
      let url = '/api/' + path
      let route = table.find((r) =>
        r.method == (init.method ?? 'GET') &&
        (r.path == url ||
          r.path.endsWith('*') && url.startsWith(r.path.slice(0, -1)))
      )!
      // A browser says how long a file's body is; a Request made here doesn't.
      let headers = new Headers(init.headers)
      if (init.body instanceof Blob) {
        headers.set('content-length', String(init.body.size))
      }
      let answer = await route.handle(
        new Request('https://photos.test' + url, { ...init, headers }),
      )
      let body = await answer.json()
      if (!answer.ok) {
        throw Object.assign(new Error(body.message), { status: answer.status })
      }
      return body
    },
  }
}

let interrupted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {
      once: true,
    })
  })

test('upload admission checks the whole batch against unused browser space, and asks to keep what it took', async () => {
  let files = [photo(1), photo(2)]
  let bytes = files.reduce((sum, file) => sum + file.size, 0)
  let usage = 1, kept = 0
  let queue = uploads({
    ...disk(),
    scope: 'photos',
    online: () => false,
    ask: () => Promise.reject(new Error('Offline')),
    storage: {
      estimate: () => Promise.resolve({ quota: bytes, usage }),
      persist: () => Promise.resolve(!!++kept),
    },
  })
  let watch = queue.watch()
  try {
    await throws(() => queue.add(files), 'won’t fit in browser storage')
    equal([watch.value, kept], [[], 0])

    usage = 0
    equal((await queue.add(files)).length, 2)
    equal([watch.value.length, kept], [2, 1])
  } finally {
    watch.close()
    queue.close()
  }
})

test('a sandboxed page skips browser locks and persistence but still uploads', async () => {
  let { ask } = fixtures()
  let locked = 0, estimated = 0, persisted = 0
  let previousOrigin = globalThis.origin
  let previousNavigator = globalThis.navigator
  Object.defineProperty(globalThis, 'origin', {
    configurable: true,
    value: 'null',
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      locks: {
        request: () => {
          locked++
          return Promise.reject(new Error('Locks access denied'))
        },
      },
      storage: {
        estimate: () => {
          estimated++
          return Promise.reject(new Error('Storage access denied'))
        },
        persist: () => {
          persisted++
          return Promise.reject(new Error('Storage access denied'))
        },
      },
    },
  })
  let queue = uploads({
    ...disk(),
    scope: 'sandboxed-photos',
    ask,
  })
  try {
    let ids = await queue.add([photo(1)])
    let rows = await until(queue, (rows) => complete(rows) == 1)
    equal(rows.map((row) => row.entity.eid), ids)
    equal([locked, estimated, persisted], [0, 0, 0])
  } finally {
    queue.close()
    Object.defineProperty(globalThis, 'origin', {
      configurable: true,
      value: previousOrigin,
    })
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: previousNavigator,
    })
  }
})

test('a photo batch resumes after reopening halfway, then after an offline interval', async () => {
  let { server, ask } = fixtures()
  let opts = disk()
  let cache = uploadDisk('photos', opts.indexedDB)
  // Only `limit` photos are begun; the connection hangs on any other.
  let online = true, limit = 4, inFlight = 0, most = 0
  let begun = new Set<string>()
  let names: string[] = []
  let page = client(loadVocab({}), [], { vault: false })
  let open = () =>
    uploads({
      ...opts,
      scope: 'photos',
      online: () => online,
      ask: async (path, init) => {
        let sha = path.split('/')[1]
        if (!begun.has(sha)) {
          if (begun.size >= limit) return await interrupted(init.signal!)
          begun.add(sha)
        }
        inFlight++
        most = Math.max(most, inFlight)
        try {
          let result = await ask(path, init)
          if (result.attachment) {
            names.push(decodeURIComponent(JSON.parse(init.body as string).name))
          }
          return result
        } finally {
          inFlight--
        }
      },
    }, page)
  let first = open()
  try {
    let ids = await first.add(Array.from({ length: 8 }, (_, n) => ({
      file: photo(n),
      path: `Holiday/photo-${n}.jpg`,
    })))
    let halfway = await until(first, (rows) => complete(rows) == 4)
    equal(halfway.length, 8)
    equal(page.read('.upload.status=done').length, 4)
    for (let row of halfway) {
      equal(!!await first.file(row.entity.eid), !row.upload_result)
    }
    first.close()

    // A refresh makes a new graph and keeps the files in the same IndexedDB.
    page.close()
    page = client(loadVocab({}), [], { vault: false })
    limit = begun.size + 2
    let second = open()
    try {
      await second.ready
      equal(page.read('.upload.status=done').length, 4)
      let threeQuarters = await until(second, (rows) => complete(rows) == 6)
      online = false
      opts.events.dispatchEvent(new Event('offline'))
      equal(threeQuarters.length, 8)
      equal((await server.read('.attachment')).length, 6)
      let before = begun.size
      await second.add([])
      equal(begun.size, before)

      limit = Infinity
      online = true
      opts.events.dispatchEvent(new Event('online'))
      let finished = await until(second, (rows) => complete(rows) == 8)
      equal(finished.map((row) => row.entity.eid).sort(), ids.sort())
      equal(await cache.read(ids[0]), undefined)
      equal(new Set(names).size, 8)
      equal(names.length, 8)
      ok(most <= 3)
      let attachments = new Map(
        (await server.read('.attachment&*')).map((
          row,
        ) => [
          row.entity.eid,
          (row.attachment as { artifact?: string })?.artifact,
        ]),
      )
      for (let row of finished) {
        let result = row.upload_result!
        equal(uploadedBytes(row), row.upload.bytes)
        equal(result.w, 640)
        equal(result.h, 480)
        equal(row.upload.path, 'Holiday/' + row.upload.name)
        equal(attachments.get(result.attachment), result.blob)
      }
    } finally {
      second.close()
    }
  } finally {
    cache.close()
    first.close()
    page.close()
  }
})

test('a form can reopen finished uploads and remove each receipt without keeping the files', async () => {
  let { ask } = fixtures()
  let opts = { ...disk(), scope: 'book', ask, keepReceipts: true }
  let cache = uploadDisk(opts.scope, opts.indexedDB)
  let queue = uploads(opts)
  try {
    let [one, two] = await queue.add([photo(1), photo(2)])
    let rows = await until(queue, (rows) => complete(rows) == 2)
    equal(await cache.file(one), undefined)
    let receipt = rows.find((row) => row.entity.eid == two)!.upload_result
    queue.close()

    queue = uploads(opts)
    await queue.ready
    let watch = queue.watch()
    equal(complete(watch.value), 2)
    await queue.cancel(one)
    equal(watch.value.map((row) => row.entity.eid), [two])
    queue.close()

    queue = uploads(opts)
    await queue.ready
    equal(queue.watch().value.map((row) => row.upload_result), [receipt])
    await queue.cancel(two)
    equal(await cache.read(two), undefined)
  } finally {
    queue.close()
    cache.close()
  }
})

test('cancel clears cached files and reopening names a file missing from the cache', async () => {
  let opts = disk()
  let open = () =>
    uploads({
      ...opts,
      scope: 'photos',
      online: () => false,
      ask: () => Promise.reject(new Error('Offline')),
    })
  let first = open()
  let cache = uploadDisk('photos', opts.indexedDB)
  try {
    let [cancelled, missing] = await first.add([photo(1), photo(2)])
    await first.cancel(cancelled)
    equal(await cache.file(cancelled), undefined)
    equal(await cache.read(cancelled), undefined)
    first.close()

    let db = await request(opts.indexedDB.open('yaks:uploads:photos', 1))
    try {
      let tx = db.transaction('files', 'readwrite')
      let committed = done(tx)
      tx.objectStore('files').delete(missing)
      await committed
    } finally {
      db.close()
    }

    let reopened = open()
    try {
      await reopened.ready
      let [row] = await until(reopened, (rows) => rows.length > 0)
      equal(row.entity.eid, missing)
      ok(row.upload_failed?.missing)
      ok(row.upload_failed?.reason.includes('Choose photo-2.jpg again'))
      await reopened.cancel(missing)
      equal(await cache.read(missing), undefined)
    } finally {
      reopened.close()
    }
  } finally {
    cache.close()
    first.close()
  }
})

test('one refused pending upload leaves the rest of its batch free to register and send', async () => {
  let kept = photo(1), refused = photo(2), waiting = photo(3)
  let time = clock()
  let full = true
  let { ask } = fixtures()
  let saved: string[] = []
  let queue = uploads({
    ...disk(),
    scope: 'batch',
    clock: time,
    store: () => ({
      by: 'owner',
      readOnce: () => Promise.resolve([]),
      apply: (rows) => {
        let names = rows.map((row) =>
          (row.pending_upload as { name: string }).name
        )
        if (names.includes(refused.name)) {
          throw new WriteRefused(rows, {
            error: 'BadFile',
            message: 'Choose a different name.',
          })
        }
        if (full && names.includes(waiting.name)) {
          throw new WriteRefused(rows, {
            error: 'space_full',
            message: 'Your space is full.',
          })
        }
        saved.push(...names)
        return Promise.resolve()
      },
    }),
    ask,
  })
  try {
    let [one, two, three] = await queue.add([kept, refused, waiting])
    let rows = await until(
      queue,
      (rows) =>
        rows.every((row) =>
          row.upload_result || row.upload_failed || row.upload_waiting
        ),
    )
    equal(saved, [kept.name])
    ok(rows.find((row) => row.entity.eid === one)?.upload_result)
    let failed = rows.find((row) => row.entity.eid === two)!
    equal(uploadProgress(failed, true).state, 'failed')
    equal((await queue.file(two))?.size, refused.size)
    let deferred = rows.find((row) => row.entity.eid === three)!
    equal(uploadProgress(deferred, true).state, 'retrying')
    ok(uploadProgress(deferred, true).message.includes('space is full'))
    full = false
    await time.advance(300_000)
    await until(queue, (rows) => complete(rows) === 2)
    equal(saved, [kept.name, waiting.name])
  } finally {
    queue.close()
  }
})

test('a form accepting whole files gets the original bytes and name, including after a retry', async () => {
  let file = photo(1)
  let requests: RequestInit[] = []
  let time = clock()
  let queue = uploads({
    ...disk(),
    scope: 'icon',
    parts: false,
    clock: time,
    ask: (_path, init) => {
      requests.push(init)
      if (requests.length == 1) {
        throw Object.assign(new Error('Unavailable'), { status: 503 })
      }
      return Promise.resolve({
        eid: 'a'.repeat(64),
        attachment: 'icon',
        url: '/icon',
        mime: file.type,
        bytes: file.size,
      })
    },
  })
  try {
    let [eid] = await queue.add([file])
    let [row] = await until(queue, ([row]) => !!row?.upload_waiting)
    let progress = uploadProgress(row, queue.online)
    equal(progress.state, 'retrying')
    ok(progress.message.includes('device'))
    ok(!progress.message.includes('Unavailable'))
    equal(uploadProgress(row, false).state, 'waiting')
    equal((await queue.file(eid))?.size, file.size)
    await time.advance(1000)
    await until(queue, ([row]) => !!row?.upload_result)
    equal(requests.length, 2)
    for (let { body, headers } of requests) {
      if (!(body instanceof Blob)) throw new Error('Expected a file body')
      equal(await body.arrayBuffer(), await file.arrayBuffer())
      equal(new Headers(headers).get('x-yak-name'), file.name)
    }
  } finally {
    queue.close()
  }
})

test('a failed upload keeps its file for retry, from the same queue only', async () => {
  let opts = disk()
  let time = clock()
  let { ask } = fixtures()
  let attempt = 0
  let open = (scope: string) =>
    uploads({
      ...opts,
      scope,
      clock: time,
      ask: (path, init) => {
        attempt++
        if (attempt <= 2) {
          throw Object.assign(new Error('Try again'), {
            status: attempt == 1 ? 503 : 403,
          })
        }
        return ask(path, init)
      },
    })
  let first = open('first')
  try {
    let [eid] = await first.add([photo(2)])
    await until(first, ([row]) => !!row?.upload_waiting)
    await time.advance(1000)
    await until(first, ([row]) => !!row?.upload_failed)
    first.close()
    let other = open('other')
    let reopened = open('first')
    try {
      await Promise.all([other.ready, reopened.ready])
      let watch = other.watch()
      equal(watch.value, [])
      watch.close()
      await reopened.retry(eid)
      let [row] = await until(reopened, ([row]) => !!row?.upload_result)
      ok(row.upload_result)
      // Two refused asks, then where it stands, its one part, and its receipt.
      equal(attempt, 5)
    } finally {
      other.close()
      reopened.close()
    }
  } finally {
    first.close()
  }
})

test('a reception on a dropping connection: every photo arrives, through hangs, lost answers, a locked phone and a closed tab', async () => {
  let { server, ask } = fixtures()
  let opts = disk()
  let time = clock()
  let online = true, shown = true, asked = 0
  // A slow phone's connection, 24 KB a second: slower than the pace a
  // request is first given, so a large part is dropped before it gets
  // through, then given longer. One request in ten is dropped on its way, one
  // hangs until given up, and one reaches the door but its answer is lost.
  let seed = 7
  let roll = () => (seed = seed * 48271 % 2147483647) / 2147483647
  let flaky = async (path: string, init: RequestInit) => {
    asked++
    if (!online) throw new TypeError('Offline')
    let r = roll()
    if (r < 0.1) throw new TypeError('Dropped')
    if (r < 0.2) return await interrupted(init.signal!)
    let bytes = init.body instanceof Blob ? init.body.size : 0
    await Promise.race([
      new Promise((on) => time.after(bytes / 24, () => on(null))),
      interrupted(init.signal!),
    ])
    let answer = await ask(path, init)
    if (r < 0.3) throw new TypeError('Answer lost')
    return answer
  }
  let open = () =>
    uploads({
      ...opts,
      scope: 'reception',
      clock: time,
      online: () => online,
      visible: () => shown,
      ask: flaky,
    })
  let say = (type: string) => opts.events.dispatchEvent(new Event(type))
  let done = (queue: UploadQueue) => {
    let watch = queue.watch()
    let n = complete(watch.value)
    watch.close()
    return n
  }
  // A camera's large photo goes in two parts; the rest in one.
  let big = new File([photo(99), new Uint8Array(9 * 1024 * 1024)], 'big.jpg', {
    type: 'image/jpeg',
  })
  let photos = [big, ...Array.from({ length: 11 }, (_, n) => photo(n))]
  let first = open()
  let second: UploadQueue | undefined
  try {
    let ids = await first.add(photos)
    await time.advance(3000)
    first.close() // the tab is closed partway

    second = open()
    await second.ready
    shown = false // the phone is locked for a minute
    say('visibilitychange')
    await time.advance(60_000)
    shown = true
    say('visibilitychange')
    await time.advance(5000)
    online = false // and walks out of range
    say('offline')
    await time.advance(30_000)
    online = true
    say('online')
    for (let s = 0; s < 7200 && done(second) < photos.length; s++) {
      await time.advance(1000)
    }
    let watch = second.watch()
    let rows = watch.value
    watch.close()
    equal(complete(rows), photos.length)
    equal(rows.map((row) => row.entity.eid).sort(), ids.sort())
    equal(rows.filter((row) => row.upload_failed), [])
    equal((await server.read('.attachment')).length, photos.length)
    ok(asked > photos.length * 3)
  } finally {
    second?.close()
    first.close()
  }
})

// A draft's preview has an opaque origin, where the browser's own IndexedDB
// refuses every call even when the app hands it in.
test('a walled page keeps files to upload for its own life', async () => {
  let had = Object.getOwnPropertyDescriptor(globalThis, 'origin')
  Object.defineProperty(globalThis, 'origin', {
    value: 'null',
    configurable: true,
  })
  try {
    let refusing = {
      open: () => {
        throw new DOMException('denied', 'SecurityError')
      },
    } as unknown as IDBFactory
    let row = { eid: 'a', upload: { name: 'a.jpg', bytes: 1 } }
    let entry = { row, file: photo(1) } as unknown as Parameters<
      ReturnType<typeof uploadDisk>['add']
    >[0][number]
    await uploadDisk('walled', refusing).add([entry])
    let again = uploadDisk('walled', refusing)
    equal((await again.list()).map(({ eid }) => eid), ['a'])
    equal((await again.file('a'))?.size, 16)
    equal(await again.remove('a'), true)
    equal(await again.list(), [])
  } finally {
    if (had) Object.defineProperty(globalThis, 'origin', had)
    else Reflect.deleteProperty(globalThis, 'origin')
  }
})
