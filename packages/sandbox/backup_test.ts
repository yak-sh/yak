// Workbenches copied out of one account and into another, whose ids differ.
import { memoryBucket } from '@yaks/blob/memory'
import type { Versions } from '@yaks/blob/version'
import { Superseded } from '@yaks/backup'
import { equal, test, throws } from '@yaks/testing'
import { restoreWorkbench, workbenchEntries } from './backup.ts'
import type { Box, Sandboxes } from './cloudflare.ts'
import {
  adoptedFiles,
  type Head,
  type SnapshotManifest,
  workbenchPrefix,
} from './recovery.ts'

let account = (name: string) => {
  let adopted: Record<string, Head | SnapshotManifest> = {}
  let kind = (of: string): Sandboxes => ({
    idFromName: (at) => `${name}-${of}-${at}`,
    get: (id) =>
      ({
        adopt: (head: Head | SnapshotManifest) => {
          adopted[String(id)] = head
          return Promise.resolve()
        },
      }) as unknown as Box,
  })
  return {
    adopted,
    ...memoryBucket(),
    host: { WORKBENCH: kind('bench'), CODER: kind('coder') },
  }
}
let archive = async (
  { bucket }: ReturnType<typeof account>,
  id: string,
  name: string,
  text: string,
) => {
  let key = `${workbenchPrefix(id)}${name}`
  await bucket.put(key + '.tar.gz', text)
  await bucket.put(key + '.json', '{}')
}
let lent = {
  read: () =>
    Promise.resolve([
      { entity: { eid: '1' }, lent: { to: 'ann', within: 'space' } },
      { entity: { eid: '2' }, lent: { to: 'bo', within: 'space' } },
    ]),
}

test("a workbench's current files reach its owner's container in a new account", async () => {
  let from = account('old'), to = account('new')
  await archive(from, 'old-bench-build-space-ann', 'b', 'first')
  await archive(from, 'old-bench-build-space-ann', 'a', 'current')
  // An archive still uploading its receipt is not current yet.
  await from.bucket.put('workbench/old-bench-build-space-ann/c.tar.gz', 'cut')
  await archive(from, 'old-coder-build-space-bo', 'a', 'coder')
  await archive(from, 'old-bench-nobody', 'a', 'stray')

  let owners = [], unowned: unknown
  for await (let entry of workbenchEntries(from.bucket, lent, from.host)) {
    let restored = { metadata: entry.metadata, body: await entry.open() }
    let owner = await restoreWorkbench(restored, to.bucket, to.host)
    if (owner) owners.push(owner)
    else unowned = await new Response(restored.body).json()
  }
  equal(owners, [
    { within: 'space', to: 'ann', coder: false },
    { within: 'space', to: 'bo', coder: true },
  ])
  equal(unowned, ['old-bench-nobody'])
  let files = Object.fromEntries(
    Object.entries(to.adopted).map(([id, saved]) => {
      let [{ key, size }] = adoptedFiles(saved)
      let bytes = to.held.get(key)!
      equal(bytes.length, size)
      equal(key.startsWith(workbenchPrefix(id)), true)
      return [id, new TextDecoder().decode(bytes)]
    }),
  )
  equal(files, {
    'new-bench-build-space-ann': 'current',
    'new-coder-build-space-bo': 'coder',
  })
})

test('an erased workbench is read through and put nowhere', async () => {
  let from = account('old'), to = account('new')
  await archive(from, 'old-bench-build-space-ann', 'a', 'erased')
  let read = 0
  for await (let entry of workbenchEntries(from.bucket, lent, from.host)) {
    let body = (await entry.open()).pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({ flush: () => void read++ }),
    )
    let owner = await restoreWorkbench(
      { metadata: entry.metadata, body },
      to.bucket,
      to.host,
      ({ within }) => within == 'space',
    )
    equal(owner, undefined)
    if (!entry.metadata) await body.cancel()
  }
  equal([read, to.held.size, Object.keys(to.adopted).length], [1, 0, 0])
})

let ANN = 'old-bench-build-space-ann'
let uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`
let keyOf = (n: number) => `${workbenchPrefix(ANN)}${uuid(n)}.tar.gz`
// Archives named by number, and the manifest listing them in this order.
let chain = async (
  { bucket }: ReturnType<typeof account>,
  receipt: number,
  files: [number, string][],
) => {
  for (let [n, text] of files) await bucket.put(keyOf(n), text)
  await bucket.put(
    `${workbenchPrefix(ANN)}${uuid(receipt)}.snapshot.json`,
    JSON.stringify({
      version: 2,
      at: '2026-12-31T00:00:00.000Z',
      files: files.map(([n, text]) => ({ key: keyOf(n), size: text.length })),
    }),
  )
}
let first = async (from: ReturnType<typeof account>) => {
  for await (let entry of workbenchEntries(from.bucket, lent, from.host)) {
    return entry
  }
}
let read = async (body: ReadableStream<Uint8Array>) =>
  await new Response(body).text()
// The text's bytes, `size` to a chunk, whatever archive they belong to.
let chunked = (text: string, size: number) => {
  let bytes = new TextEncoder().encode(text), at = 0
  return new ReadableStream<Uint8Array>({
    pull: (out) => {
      if (at >= bytes.length) return out.close()
      out.enqueue(bytes.slice(at, at += size))
    },
  })
}
let chained = async () => {
  let from = account('old')
  // The older snapshot shares the base, and its receipt sorts after.
  await chain(from, 8, [[5, 'base'], [9, 'older']])
  await chain(from, 7, [[5, 'base'], [3, 'one'], [1, 'second']])
  return from
}

for (let size of [1, 5, 100]) {
  test(`a chain is restored as its archives in order, ${size} bytes at a time`, async () => {
    let from = await chained(), to = account('new')
    let entry = (await first(from))!
    let text = await read(await entry.open())
    equal(text, 'baseonesecond')
    await restoreWorkbench(
      { metadata: entry.metadata, body: chunked(text, size) },
      to.bucket,
      to.host,
    )
    let id = 'new-bench-build-space-ann'
    let files = adoptedFiles(to.adopted[id])
    equal(
      files.map(({ key }) => new TextDecoder().decode(to.held.get(key)!)),
      ['base', 'one', 'second'],
    )
    equal(files.every(({ key }) => key.startsWith(workbenchPrefix(id))), true)
    // The restored account backs the same snapshot up again.
    equal(await read(await (await first(to))!.open()), text)
  })
}

test('a chain cut short, too long or missized is never adopted', async () => {
  let entry = (await first(await chained()))!
  let { workbench } = entry.metadata as { workbench: Record<string, unknown> }
  let refused = async (text: string, sizes: number[], why: string) => {
    let to = account('new')
    let metadata = { workbench: { ...workbench, sizes } } as never
    await throws(
      () =>
        restoreWorkbench(
          { metadata, body: chunked(text, 2) },
          to.bucket,
          to.host,
        ),
      why,
    )
    equal(Object.keys(to.adopted), [])
    equal([...to.held.keys()].filter((key) => key.endsWith('.json')), [])
  }
  await refused('baseonesec', [4, 3, 6], 'cut short')
  await refused('baseonesecondmore', [4, 3, 6], 'longer than its archives')
  await refused('baseonesecond', [4, 3, 5], 'sizes are invalid')
})

test('a current snapshot that lacks an archive fails the backup', async () => {
  let gone = await chained()
  await gone.bucket.delete(keyOf(3))
  await throws(() => first(gone), 'lacks')
  let missized = await chained()
  await missized.bucket.put(keyOf(3), 'another size')
  await throws(() => first(missized), 'lacks')
  let lone = account('old')
  await lone.bucket.put(`${workbenchPrefix(ANN)}a.json`, '{}')
  await throws(() => first(lone), 'lacks')
})

test('a snapshot deleted while it is copied gives way to the current one', async () => {
  let from = await chained()
  let entry = (await first(from))!
  let reader = (await entry.open()).getReader()
  equal(new TextDecoder().decode((await reader.read()).value), 'base')
  await chain(from, 6, [[2, 'compacted']])
  await from.bucket.delete([keyOf(5), keyOf(3), keyOf(1)])
  let error: unknown
  try {
    while (!(await reader.read()).done);
  } catch (e) {
    error = e
  }
  equal(error instanceof Superseded, true)
  let next = (error as Superseded).entry!
  equal([next.name, next.revision == entry.revision], [entry.name, false])
  equal(await read(await next.open()), 'compacted')
})

test('a listing that saves overtook is taken again', async () => {
  let from = await chained(), lists = 0
  let list: Versions['list'] = from.bucket.list
  let bucket: Versions = {
    get: from.bucket.get,
    list: async (options) => {
      let page = await list(options)
      // The archive landed after the listing passed its key.
      return lists++ ? page : {
        ...page,
        objects: page.objects.filter(({ key }) => key != keyOf(1)),
      }
    },
  }
  let { value } = await workbenchEntries(bucket, lent, from.host).next()
  equal(await read(await value!.open()), 'baseonesecond')
})
