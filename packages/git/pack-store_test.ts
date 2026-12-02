// Stored clone packs over a bucket in memory.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { fromChunks, gathered, type Objects } from '@yaks/blob'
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
  let packs = (tip: string) =>
    storedPacks(history(tip), bucket, tip, () => Promise.resolve(tip))
  return { packs, seen }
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
