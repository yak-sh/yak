// A bucket copied while it changes, through a whole backup and restore.
import { memoryBucket } from '@yaks/blob/memory'
import type { Versions } from '@yaks/blob/version'
import { equal, ok, test, throws } from '@yaks/testing'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import {
  bucketEntries,
  type Files,
  filesOf,
  pagedFiles,
  type Reference,
  settledOf,
  SMALL,
} from './bucket.ts'
import { backup, type Payload, restore, type Root } from './mod.ts'
import type { Version } from '@yaks/blob/version'
import type { Checkpoints } from './paged-types.ts'

let identity = await generateIdentity()
let recipient = await identityToRecipient(identity)
let DAY = 86_400_000
let start = Date.parse('2026-01-01')

let vault = () => {
  let objects = new Map<string, Uint8Array>(),
    cache = new Map<string, Payload>()
  let pinned: Root | undefined
  let sent = { parts: 0, bytes: 0 }
  let destination = {
    put: (name: string, body: Uint8Array) => {
      sent.parts++
      sent.bytes += body.length
      objects.set(name, body)
      return Promise.resolve('1')
    },
    get: (name: string) => Promise.resolve(objects.get(name)!),
  }
  let anchor = {
    record: (root: Root) => Promise.resolve(void (pinned = root)),
    read: () => Promise.resolve(pinned),
  }
  let night = async (files: Files) => {
    sent = { parts: 0, bytes: 0 }
    await backup(
      { id: 's', compatibility: '1', entries: bucketEntries(files) },
      destination,
      anchor,
      [recipient],
      {
        clock: { now: () => start },
        expiresAt: '2026-01-10',
        reuse: {
          get: (key) => Promise.resolve(cache.get(key)),
          put: (key, payload) => Promise.resolve(void cache.set(key, payload)),
        },
      },
    )
    return sent
  }
  let restored = async () => {
    let { entries } = await restore(
      pinned!,
      { source: 's' },
      destination,
      anchor,
      identity,
    )
    let read: [Version, string][] = [], missing: Reference[] = []
    let files: Record<string, string> = {}
    for await (let entry of entries) {
      let settled = await settledOf(entry)
      if (settled) {
        missing = settled.missing
        for (let [version, text] of read) {
          if (settled.stands(version)) files[version.key] = text
        }
        continue
      }
      for await (let { version, body } of filesOf(entry)) {
        read.push([version, await new Response(body).text()])
      }
    }
    return { files, missing, read }
  }
  return { night, restored, anchor }
}

let filled = async (files: Record<string, string>) => {
  let time = start
  let memory = memoryBucket(() => time)
  for (let [key, text] of Object.entries(files)) {
    await memory.bucket.put(key, text)
  }
  return { ...memory, later: () => void (time += DAY) }
}
let texts = (held: Map<string, Uint8Array>) =>
  Object.fromEntries(
    [...held].map(([key, bytes]) => [key, new TextDecoder().decode(bytes)]),
  )
// Pages of two keys, with something done before the nth of them is listed.
let listing = (
  bucket: Versions,
  before: (page: number) => unknown,
): Versions => {
  let page = 0
  return {
    get: bucket.get,
    list: async (options) => {
      await before(++page)
      return await bucket.list({ limit: 2, ...options })
    },
  }
}

test('every file comes back, and a quiet night sends only the settling', async () => {
  let big = 'x'.repeat(SMALL + 1)
  let { bucket, held } = await filled({ a: 'one', b: '', c: big, d: 'four' })
  let v = vault()
  let first = await v.night({ name: 'f', bucket })
  equal((await v.restored()).files, texts(held))
  let second = await v.night({ name: 'f', bucket })
  ok(second.parts < first.parts)
  equal((await v.restored()).files, texts(held))
})

test('a new day of files leaves the packs of earlier days as they were', async () => {
  let old = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => [`k${i}`, crypto.randomUUID()]),
  )
  let { bucket, held, gets, later } = await filled(old)
  let v = vault()
  await v.night({ name: 'f', bucket })
  later()
  await bucket.put('k25a', 'new')
  gets.length = 0
  await v.night({ name: 'f', bucket })
  equal(gets.map(({ key }) => key), ['k25a'])
  equal((await v.restored()).files, texts(held))
})

test('a file replaced as it is read is copied as what replaced it', async () => {
  let { bucket, held } = await filled({ a: 'one', b: 'old', c: 'three' })
  let once = true
  let v = vault()
  await v.night({
    name: 'f',
    bucket: {
      list: bucket.list,
      get: async (key, options) => {
        if (key == 'b' && once) {
          once = false
          await bucket.put('b', 'new')
        }
        return await bucket.get(key, options)
      },
    },
  })
  equal((await v.restored()).files, { a: 'one', b: 'new', c: 'three' })
  equal((await v.restored()).files, texts(held))
})

test('a file deleted as it is read is left out, and its pack is kept', async () => {
  let { bucket } = await filled({ a: 'one', b: 'two' })
  let v = vault()
  await v.night({
    name: 'f',
    bucket: {
      list: bucket.list,
      get: async (key, options) => {
        if (key == 'b') await bucket.delete('b')
        return await bucket.get(key, options)
      },
    },
  })
  equal((await v.restored()).files, { a: 'one' })
})

test('a file deleted after it was copied does not stand', async () => {
  let { bucket } = await filled({ a: '1', b: '2', c: '3' })
  let v = vault()
  // Three keys are two pages, so the third page begins the settling.
  await v.night({
    name: 'f',
    bucket: listing(bucket, (page) => page == 3 && bucket.delete('a')),
  })
  let { files, read } = await v.restored()
  equal(files, { b: '2', c: '3' })
  ok(read.some(([{ key }]) => key == 'a'))
})

test('a release landing behind the listing brings the bytes it names', async () => {
  let { bucket, held } = await filled({
    'sha/1': 'one',
    'sha/2': 'two',
    'z/index': '1',
  })
  let v = vault()
  // The fourth page is the settling's second, already past `sha/`.
  await v.night({
    name: 'f',
    names: (key) => key == 'z/index' ? ['sha/'] : [],
    bucket: listing(bucket, async (page) => {
      if (page != 4) return
      await bucket.put('sha/0', 'new')
      await bucket.put('z/index', '0')
    }),
  })
  equal((await v.restored()).files, texts(held))
})

test('what the rest of the backup names is copied, or said to be missing', async () => {
  let { bucket } = await filled({ a: '1' })
  let v = vault()
  await v.night({
    name: 'f',
    bucket,
    references: async function* () {
      await bucket.put('b', 'landed')
      yield { key: 'a', by: 'app' }
      yield { key: 'b', by: 'app' }
      yield { key: 'lost', by: 'app' }
      yield { key: 'lost', by: 'other' }
    },
  })
  let { files, missing } = await v.restored()
  equal(files, { a: '1', b: 'landed' })
  equal(missing, [{ key: 'lost', by: 'app' }])
})

test('a bucket that never settles fails, and no backup is anchored', async () => {
  let { bucket } = await filled({ head: '0' })
  let v = vault()
  await throws(
    () =>
      v.night({
        name: 'f',
        names: () => ['named/'],
        bucket: listing(bucket, (page) => bucket.put('head', `${page}`)),
      }),
    'kept changing',
  )
  equal(await v.anchor.read(), undefined)
})

test('a large file is sent as it is read', async () => {
  let MB = 1024 * 1024, chunks = 12, pulled = 0, ahead = 0
  let uploaded = new Date(start)
  let object = { key: 'big', size: chunks * MB, etag: 'e', uploaded }
  let bucket: Versions = {
    list: () => Promise.resolve({ objects: [object], truncated: false }),
    get: () =>
      Promise.resolve({
        ...object,
        arrayBuffer: () => Promise.reject(new Error('read whole')),
        body: new ReadableStream({
          pull: (out) => {
            if (pulled == chunks) return out.close()
            pulled++
            out.enqueue(new Uint8Array(MB))
          },
        }),
      }),
  }
  let sent = 0
  let pinned: Root | undefined
  await backup(
    {
      id: 's',
      compatibility: '1',
      entries: bucketEntries({ name: 'f', bucket }),
    },
    {
      put: (_, body) => {
        ahead = Math.max(ahead, pulled * MB - sent)
        sent += body.length
        return Promise.resolve('1')
      },
    },
    { record: (root) => Promise.resolve(void (pinned = root)) },
    [recipient],
    { clock: { now: () => start }, expiresAt: '2026-01-10' },
  )
  ok(pinned)
  equal(pulled, chunks)
  ok(ahead <= 8 * MB, `${ahead} bytes were held`)
})

// Checkpoints as storage keeps them: JSON, so a value that is not JSON fails.
let checkpoints = () => {
  let kept = new Map<string, string>()
  let work: Checkpoints = {
    get: <T>(name: string) =>
      Promise.resolve(
        kept.has(name) ? JSON.parse(kept.get(name)!) as T : undefined,
      ),
    put: <T>(name: string, value: T) =>
      Promise.resolve(void kept.set(name, JSON.stringify(value))),
  }
  return work
}

test('a paged copy restores what bucketEntries does, one page at a time', async () => {
  let big = 'x'.repeat(SMALL + 1)
  let { bucket, held } = await filled({
    a: 'one',
    b: 'old',
    c: big,
    d: 'four',
    e: 'five',
  })
  let source = pagedFiles({ name: 'f', bucket }, 2)
  let work = checkpoints()
  let files: Record<string, string> = {}
  let read: [Version, string][] = []
  let cursor: string | undefined
  let pages = 0
  for (;;) {
    let page = await source.page(cursor, work)
    pages++
    for (let entry of page.entries) {
      let body = await entry.open()
      let settled = await settledOf({ body, metadata: entry.metadata })
      if (settled) {
        for (let [version, text] of read) {
          if (settled.stands(version)) files[version.key] = text
        }
        continue
      }
      for await (let file of filesOf({ body, metadata: entry.metadata })) {
        read.push([file.version, await new Response(file.body).text()])
      }
    }
    if (!page.next) break
    cursor = page.next
  }
  ok(pages > 5)
  equal(files, texts(held))
})
