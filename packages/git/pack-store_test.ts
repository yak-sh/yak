// Stored clone packs over a bucket in memory.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { fromChunks, gathered, ObjectChanged, type Objects } from '@yaks/blob'
import type { History } from './objects.ts'
import { storedPacks } from './pack-store.ts'

let A = 'a'.repeat(40), B = 'b'.repeat(40)

async function* once(bytes: Uint8Array) {
  yield bytes
}

// Repositories whose ref stands at their tip, each pack build counted while
// its bytes are made.
let fixture = () => {
  let held = new Map<string, Uint8Array>()
  let bucket = {
    open: (key: string) => {
      let bytes = held.get(key)
      return Promise.resolve(
        bytes && {
          size: bytes.length,
          read: (r?: { from: number; to: number }) =>
            fromChunks(once(bytes.slice(r?.from ?? 0, r && r.to + 1))),
        },
      )
    },
    put: async (key: string, sent: { stream: ReadableStream<Uint8Array> }) =>
      void held.set(key, await gathered(sent)),
    delete: (key: string) => Promise.resolve(void held.delete(key)),
  } as unknown as Objects
  let seen = { building: 0, most: 0, built: [] as string[] }
  let history = (tip: string) =>
    ({
      catalog: () => Promise.resolve(new Map([[tip, []]])),
      packObjects: () =>
        fromChunks((async function* () {
          seen.most = Math.max(seen.most, ++seen.building)
          await new Promise((r) => setTimeout(r, 5))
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

test('a pack another process replaces during a refresh is read again', async () => {
  let { packs, seen, bucket } = fixture(), other = fixture()
  await packs(A, 'main').refresh(A)
  await other.packs(B, 'main').refresh(B)
  let theirs = await (await other.bucket.open('main'))!.read()
  // Between this process opening A's pack and reading its catalog, another
  // publishes B's.
  let raced = false
  let racing = {
    ...bucket,
    open: async (key: string) => {
      let object = await bucket.open(key)
      return object && {
        ...object,
        read: async (range?: { from: number; to: number }) => {
          if (!range?.from || raced) return object.read(range)
          raced = true
          await bucket.put('main', { stream: theirs })
          throw new ObjectChanged(key)
        },
      }
    },
  } as Objects
  await packs(B, 'main', racing).refresh(B)
  assertEquals([raced, seen.built], [true, [A]])
})
