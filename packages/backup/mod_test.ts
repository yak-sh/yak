import { equal, ok, test, throws } from '@yaks/testing'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import {
  type Anchor,
  backup,
  type Destination,
  PART_BYTES,
  type Payload,
  restore,
  type Reuse,
  type Root,
  type Source,
  type SourceEntry,
} from './mod.ts'

let identity = await generateIdentity(), other = await generateIdentity()
let recipient = await identityToRecipient(identity),
  second = await identityToRecipient(other)
let clock = { now: () => Date.parse('2026-01-01') }
let first = { clock, expiresAt: '2026-01-10', retainUntil: '2026-01-15' }
let expected = { source: 'site', compatibility: 'v1' }
let source = (...entries: SourceEntry[]): Source => ({
  id: expected.source,
  compatibility: expected.compatibility,
  entries: (async function* () {
    yield* entries
  })(),
})
let file = (name: string, value: string): SourceEntry => ({
  name,
  revision: value,
  open: () => new Blob([value]).stream(),
})
let memory = () => {
  let objects = new Map<string, Uint8Array>(),
    cache = new Map<string, Payload>()
  let writes: { name: string; version: string; expiresAt: string }[] = [],
    reads: string[] = []
  let pinned: Root | undefined
  let destination: Destination = {
    put: (name, body, expiresAt) => {
      let version = crypto.randomUUID()
      writes.push({ name, version, expiresAt })
      objects.set(version, body)
      return Promise.resolve(version)
    },
    get: (name, version) => {
      reads.push(version)
      let body = objects.get(version)
      if (
        !body ||
        !writes.some((write) =>
          write.version === version && write.name === name
        )
      ) {
        return Promise.reject(new Error('missing exact version'))
      }
      return Promise.resolve(body)
    },
  }
  let anchor: Anchor = {
    record: (root) => {
      equal(writes.at(-1)?.version, root.version)
      pinned = structuredClone(root)
      return Promise.resolve()
    },
    read: () => Promise.resolve(pinned),
  }
  let reuse: Reuse = {
    get: (key) => Promise.resolve(cache.get(key)),
    put: (key, payload) => {
      cache.set(key, payload)
      return Promise.resolve()
    },
  }
  return { objects, writes, reads, destination, anchor, reuse }
}
type Fixture = ReturnType<typeof memory>
let saving = (
  f: Fixture,
  src: Source,
  to = [recipient],
  expiresAt = first.expiresAt,
) =>
  backup(src, f.destination, f.anchor, to, {
    ...first,
    expiresAt,
    reuse: f.reuse,
  })
let opening = (f: Fixture, root: Root, key = identity, now = clock.now) =>
  restore(root, expected, f.destination, f.anchor, key, undefined, now)
let texts = async (f: Fixture, root: Root, key = identity, now = clock.now) => {
  let got = []
  for await (let entry of (await opening(f, root, key, now)).entries) {
    got.push([
      entry.name,
      entry.count,
      entry.metadata,
      await new Response(entry.body).text(),
    ])
  }
  return got
}

test('anchor contains only the root address and ciphertext digest', async () => {
  let f = memory()
  let root = await saving(
    f,
    source({
      ...file('store', 'hello'),
      count: 92,
      metadata: { id: 'db' },
      compression: 'gzip',
    }, file('empty', '')),
  )
  equal(Object.keys(await f.anchor.read() ?? {}).sort(), [
    'digest',
    'name',
    'version',
  ])
  equal(await texts(f, root), [['store', 92, { id: 'db' }, 'hello'], [
    'empty',
    0,
    undefined,
    '',
  ]])
  await throws(
    () => opening(f, { ...root, digest: 'incorrect' }),
    'independent anchor',
  )
  await throws(() => opening(f, root, other))
  await throws(
    () =>
      restore(
        root,
        { source: 'another source' },
        f.destination,
        f.anchor,
        identity,
      ),
    'source',
  )
  await throws(
    () =>
      restore(
        root,
        { ...expected, compatibility: 'v2' },
        f.destination,
        f.anchor,
        identity,
      ),
    'compatibility',
  )
})

test('a second night reuses an exact version, not a deleted or changed entry', async () => {
  let f = memory(), unchanged = file('same', 'value')
  await saving(
    f,
    source(unchanged, file('changed', 'before'), file('deleted', 'gone')),
  )
  let original = f.writes[0].version, before = f.writes.length
  let root = await backup(
    source({
      ...unchanged,
      open: () => {
        throw new Error('opened')
      },
    }, file('changed', 'after')),
    f.destination,
    f.anchor,
    [recipient],
    {
      clock: { now: () => Date.parse('2026-01-02') },
      expiresAt: '2026-01-12',
      retainUntil: '2026-01-20',
      reuse: f.reuse,
    },
  )
  equal(f.writes.at(-2)?.expiresAt, '2026-01-20T00:00:00.000Z')
  equal(f.writes.at(-1)?.expiresAt, '2026-01-15T00:00:00.000Z')
  equal(f.writes.length - before, 3) // changed payload, page, root
  let now = () => Date.parse('2026-01-02')
  equal(await texts(f, root, identity, now), [['same', 5, undefined, 'value'], [
    'changed',
    5,
    undefined,
    'after',
  ]])
  ok(f.reads.includes(original))
  equal(
    (await opening(f, root, identity, now)).inventory.createdAt,
    '2026-01-02T00:00:00.000Z',
  )
  equal(
    (await opening(f, root, identity, now)).inventory.expiresAt,
    '2026-01-15T00:00:00.000Z',
  )
})

test('recipient changes and insufficient retention both invalidate reuse', async () => {
  let f = memory(), entry = file('same', 'value')
  await saving(f, source(entry), [recipient, second])
  let before = f.writes.length
  await saving(f, source(entry), [second, recipient, second])
  equal(f.writes.length - before, 2) // page and root, same recipient set
  before = f.writes.length
  let root = await saving(f, source(entry), [second])
  equal(f.writes.length - before, 3)
  equal(await texts(f, root, other), [['same', 5, undefined, 'value']])
  await throws(() => opening(f, root, identity))
  let later = await backup(source(entry), f.destination, f.anchor, [second], {
    clock,
    expiresAt: '2026-01-16',
    reuse: f.reuse,
  })
  equal(
    (await opening(f, later, other)).inventory.expiresAt,
    '2026-01-16T00:00:00.000Z',
  )
  equal(f.writes.at(-3)?.expiresAt, '2026-01-16T00:00:00.000Z')
})

let large = (compression: SourceEntry['compression']): SourceEntry => ({
  name: 'large',
  compression,
  open: () =>
    new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array([5, 6]))
        let chunk = new Uint8Array(PART_BYTES + 17)
        chunk.fill(7)
        c.enqueue(chunk)
        c.enqueue(new Uint8Array([8, 9]))
        c.close()
      },
    }),
})

test('oversized chunks cross part boundaries and gzip is reversed incrementally', async () => {
  let f = memory()
  let root = await saving(f, source(large('gzip')))
  ok(f.objects.get(f.writes[0].version)!.length < 10_000)
  for await (let entry of (await opening(f, root)).entries) {
    let before = f.reads.length, reader = entry.body.getReader()
    let head = (await reader.read()).value!
    equal(f.reads.length - before, 2) // branch and first part, not the second part
    equal([head[0], head[1], head.at(-1)], [5, 6, 7])
    let tail = (await reader.read()).value!
    equal([tail[0], tail.at(-2), tail.at(-1)], [7, 8, 9])
    equal(head.length + tail.length, PART_BYTES + 21)
    equal((await reader.read()).done, true)
  }
})

for (let fault of ['truncated', 'reordered', 'missing']) {
  test(`restore rejects ${fault} parts`, async () => {
    let f = memory(), root = await saving(f, source(large('gzip')))
    let a = f.writes[0].version, b = f.writes[1].version
    if (fault === 'truncated') {
      f.objects.set(a, f.objects.get(a)!.subarray(0, 50))
    } else if (fault === 'reordered') {
      let saved = f.objects.get(a)!
      f.objects.set(a, f.objects.get(b)!)
      f.objects.set(b, saved)
    } else f.objects.delete(b)
    await throws(
      () => texts(f, root),
      fault === 'missing' ? 'missing exact version' : 'digest',
    )
  })
}

test('inventory pages are written and read without holding the whole inventory', async () => {
  let f = memory(),
    src: Source = {
      ...expected,
      id: expected.source,
      entries: (async function* () {
        for (let i = 0; i < 520; i++) {
          if (i === 300) equal(f.writes.length, 1)
          yield file(`${i}`, '')
        }
      })(),
    }
  let root = await saving(f, src)
  equal(f.writes.length, 5) // three pages, one branch, root
  let { inventory, entries } = await opening(f, root)
  equal(inventory.entries, 520)
  let count = 0
  for await (let entry of entries) {
    if (count === 0) equal(f.reads.length, 3) // root, branch, and only the first page
    equal(entry.name, `${count++}`)
    equal((await entry.body.getReader().read()).done, true)
  }
  equal(count, 520)
})

test('a failed source never replaces the current anchored root', async () => {
  let f = memory(), root = await saving(f, source(file('ready', 'ready')))
  await throws(
    () =>
      saving(
        f,
        source(file('some', 'some'), {
          name: 'bad',
          open: () => {
            throw new Error('source failed')
          },
        }),
      ),
    'source failed',
  )
  equal(await f.anchor.read(), root)
})

test('a live store reuses only a revision proved by its completed copy', async () => {
  let f = memory(), reads = 0
  let live = (at: string, after?: string) =>
    source({
      name: 'store',
      revision: at,
      copiedRevision: () => after,
      open() {
        reads++
        return new Blob([`copy ${reads}`]).stream()
      },
    })
  await saving(f, live('pre-cleanup', 'post-cleanup'))
  let second = await saving(f, live('post-cleanup'))
  equal((await texts(f, second))[0][3], 'copy 1')
  await saving(f, live('pre-cleanup'))
  await saving(f, live('pre-cleanup'))
  equal(reads, 3)
})
