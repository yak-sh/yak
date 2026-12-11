import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, ok, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { routes } from '@yaks/blob/routes'
import { memoryBlobs } from '@yaks/blob/store'
import { artifactDoc } from '@yaks/blob/vocab'
import { IDBFactory } from 'fake-indexeddb'
import { ask as request, done } from './idb-requests.ts'
import { client } from './mod.ts'
import { uploadDisk } from './upload-idb.ts'
import {
  type UploadBundle,
  uploadedBytes,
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

let fixtures = () => {
  let vocab = loadVocab(artifactDoc)
  let server = graph({ vocab, storage: ram(vocab) })
  let blobs = memoryBlobs()
  let door = routes({ graph: server, blobs }, { at: '/api/blob/' })
    .find((route) => route.path == '/api/blob')!
  return {
    server,
    ask: async (path: string, init: RequestInit) => {
      equal(path, 'blob')
      let answer = await door.handle(
        new Request('https://photos.test/api/blob', init),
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

test('a photo batch resumes after reopening halfway, then after an offline interval', async () => {
  let { server, ask } = fixtures()
  let opts = disk()
  let cache = uploadDisk('photos', opts.indexedDB)
  let online = true, limit = 4, started = 0, inFlight = 0, most = 0
  let names: string[] = []
  let page = client(loadVocab({}), [], { vault: false })
  let open = () =>
    uploads({
      ...opts,
      scope: 'photos',
      online: () => online,
      ask: async (path, init) => {
        if (++started > limit) return await interrupted(init.signal!)
        inFlight++
        most = Math.max(most, inFlight)
        try {
          let result = await ask(path, init)
          names.push(new Headers(init.headers).get('x-yak-name')!)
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
      equal(!!await cache.file(row.entity.eid), !row.upload_result)
    }
    first.close()

    // A refresh makes a new graph and keeps the files in the same IndexedDB.
    page.close()
    page = client(loadVocab({}), [], { vault: false })
    limit = started + 2
    let second = open()
    try {
      await second.ready
      equal(page.read('.upload.status=done').length, 4)
      let threeQuarters = await until(second, (rows) => complete(rows) == 6)
      online = false
      opts.events.dispatchEvent(new Event('offline'))
      equal(threeQuarters.length, 8)
      equal((await server.read('.attachment')).length, 6)
      let before = started
      await second.add([])
      equal(started, before)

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
      equal(attempt, 3)
    } finally {
      other.close()
      reopened.close()
    }
  } finally {
    first.close()
  }
})
