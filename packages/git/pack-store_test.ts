// Stored clone packs over a bucket in memory.

import { clock, test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  bucketObjects,
  fromChunks,
  gathered,
  ObjectChanged,
  type Objects,
} from '@yaks/blob'
import { memoryBucket } from '../blob/testing.ts'
import type { History } from './objects.ts'
import { concat, oid } from './oid.ts'
import { pack } from './pack.ts'
import { unpack } from './unpack.ts'
import { building, storedPacks } from './pack-store.ts'

let A = 'a'.repeat(40), B = 'b'.repeat(40)
let utf8 = new TextEncoder()

let fixture = () => {
  let { bucket: memory } = memoryBucket()
  let bucket = bucketObjects(memory)
  let seen = { building: 0, most: 0, built: [] as string[] }
  let history = (tip: string) =>
    ({
      catalog: () => Promise.resolve(new Map([[tip, []]])),
      packObjects: () =>
        fromChunks((async function* () {
          seen.most = Math.max(seen.most, ++seen.building)
          await Promise.resolve()
          seen.built.push(tip)
          seen.building--
          yield new Uint8Array(32)
        })()),
    }) as unknown as History
  let packs = (tip: string, key = tip, at = bucket) =>
    storedPacks(history(tip), at, key, () => Promise.resolve(tip))
  return { packs, seen, bucket }
}

test('refreshes started together build one pack at a time, each tip once', async () => {
  let { packs, seen } = fixture()
  let a = packs(A), b = packs(B)
  await Promise.all([
    a.refresh(A),
    a.refresh(A),
    a.refresh(A),
    b.refresh(B),
    b.refresh(B),
  ])
  assertEquals([seen.built.sort(), seen.most], [[A, B], 1])
})

let oldPack = (tip: string, data = new Uint8Array(32)) => {
  let header = new Uint8Array(44)
  let index = utf8.encode(JSON.stringify([[tip, []]]))
  header.set(utf8.encode(tip))
  new DataView(header.buffer).setUint32(40, index.length)
  return concat([header, index, data])
}

test('a legacy pack another process replaces during migration is read again', async () => {
  let { packs, seen, bucket } = fixture()
  await bucket.put('main', oldPack(A))
  let raced = false
  let racing: Objects = {
    ...bucket,
    open: async (key) => {
      let object = await bucket.open(key)
      return object && {
        ...object,
        read: async (range) => {
          if (!range?.from || raced) return object.read(range)
          raced = true
          await bucket.put('main', oldPack(B))
          throw new ObjectChanged(key)
        },
      }
    },
  }
  await packs(B, 'main', racing).refresh(B)
  assertEquals([raced, seen.built], [true, []])
})

test('a push probes the catalog shard for its frontier', async () => {
  let { bucket: memory } = memoryBucket()
  let bucket = bucketObjects(memory)
  let old = new Map<string, string[]>([[A, []]])
  for (let n = 0; n < 1_024; n++) {
    let oid = (n % 16).toString(16) + n.toString(16).padStart(39, '0')
    old.set(oid, [])
  }
  let added = new Map([[B, [A]]])
  let current = A
  let reads: string[] = []
  let builds: string[][] = []
  let history = {
    catalog: (tip: string) => {
      assertEquals(tip, A)
      return Promise.resolve(old)
    },
    additions: async (
      tip: string,
      held: (oids: string[]) => Promise<Set<string>>,
    ) => {
      assertEquals(tip, B)
      return { links: added, met: await held([A, B]) }
    },
    packObjects: (oids: string[]) => {
      builds.push(oids)
      return fromChunks((async function* () {
        yield new Uint8Array(32)
      })())
    },
  } as unknown as History
  let stored = storedPacks(
    history,
    {
      ...bucket,
      read: (key) => {
        if (key.includes('/index/')) reads.push(key)
        return bucket.read(key)
      },
    },
    'main',
    () => Promise.resolve(current),
  )
  await stored.refresh(A)
  await stored.refresh(A)
  current = B
  await stored.refresh(B)
  assertEquals(reads.map((key) => key.split('/index/')[1]).sort(), [
    '',
    'a',
    'b',
  ])
  assertEquals(builds.map((oids) => oids.length), [1_025, 1])
  assertEquals(builds[1], [B])
})

test('a clone joins a legacy base to the first stored segment', async () => {
  let { bucket } = fixture()
  let kind = 'blob' as const
  let first = { type: kind, bytes: utf8.encode('first') }
  let second = { type: kind, bytes: utf8.encode('second') }
  let a = await oid(kind, first.bytes), b = await oid(kind, second.bytes)
  let base = await gathered({ stream: pack(1, [first]) })
  await bucket.put('main', oldPack(a, base))
  let history = {
    catalog: () => Promise.resolve(new Map([[a, []], [b, []]])),
    packObjects: (oids: string[]) => {
      assertEquals(oids, [b])
      return pack(1, [second])
    },
  } as unknown as History
  let stored = storedPacks(history, bucket, 'main', () => Promise.resolve(b))
  await stored.refresh(b)
  let sent = await stored.objects().pack([b])
  let objects = await unpack(
    await gathered({ stream: sent }),
    () => Promise.resolve(undefined),
  )
  assertEquals([...objects.keys()].sort(), [a, b].sort())
  assertEquals(await bucket.get('main'), oldPack(a, base))
})

test('a canceled build gives up its turn promptly, a slow live one keeps it', async () => {
  let time = clock(), canceled = false
  // A canceled request: its build never settles and its timers never fire.
  let request = {
    now: time.now,
    after: (ms: number, f: () => void) =>
      time.after(ms, () => canceled && ms == 250 ? undefined : f()),
  }
  let alone = building(request)
  let ran: string[] = []
  void alone(() => {
    ran.push('slow')
    return new Promise<void>(() => {})
  })
  let next = alone(() => Promise.resolve(void ran.push('next')))
  await time.advance(30_000)
  assertEquals(ran, ['slow'])
  canceled = true
  await time.advance(1300)
  await time.advance(0)
  assertEquals(ran, ['slow', 'next'])
  await next
})
