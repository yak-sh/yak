import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { clock, test } from '@yaks/testing'
import { commitBody } from './commit.ts'
import { MAIN } from './http.ts'
import { bin, concat, type Kind, oid } from './oid.ts'
import { deflate, entry, head, type Obj } from './pack.ts'
import { mark, pkt } from './pkt.ts'
import {
  BadPush,
  pushChanges,
  receivePack,
  type Receiver,
  warm,
} from './push.ts'
import { sha1 } from './sha1.ts'
import { DIR, FILE, sorted, treeBody } from './tree.ts'
import { unpack } from './unpack.ts'

let encode = (s: string) => new TextEncoder().encode(s)
let bytes = encode('hello world')
let base: Obj = { type: 'blob', bytes }
let baseId = await oid(base.type, base.bytes)
let steps = Uint8Array.of(11, 12, 0x90, 11, 1, 33)
let delta = await deflate(steps)
let packed = (parts: Uint8Array[], count: number) => {
  let body = concat([head(count), ...parts])
  let sum = sha1()
  sum.update(body)
  return concat([body, sum.digest()])
}
let thin = packed([Uint8Array.of(0x76), bin(baseId), delta], 1)
let whole = concat([entry('blob', bytes.length), await deflate(bytes)])
let offset = packed([whole, Uint8Array.of(0x66, whole.length), delta], 2)
let expected = encode('hello world!')
let expectedId = await oid('blob', expected)

test('unpacks native offset deltas and thin reference deltas', async () => {
  for (let pack of [thin, offset]) {
    let objects = await unpack(
      pack,
      (id) => Promise.resolve(id == baseId ? base : undefined),
    )
    assertEquals(new Uint8Array(objects.get(expectedId)!.bytes), expected)
  }
})

test('refuses a corrupt pack and an unavailable thin base', async () => {
  let corrupt = thin.slice()
  corrupt[corrupt.length - 1] ^= 1
  await assertRejects(
    () => unpack(corrupt, () => Promise.resolve(base)),
    Error,
    'checksum',
  )
  await assertRejects(
    () => unpack(thin, () => Promise.resolve(undefined)),
    Error,
    'missing delta base',
  )
})

let author = { name: 'A', email: 'a@example.org', at: 0 }
let commit = (parents: string[], message: string) =>
  commitBody({
    tree: baseId,
    parents,
    author,
    committer: author,
    message,
  })
let initial = commit([], 'initial')
let before = await oid('commit', initial)
let next = commit([before], 'updated')
let after = await oid('commit', next)
let push = packed([entry('commit', next.length), await deflate(next)], 1)

let receive = (receiver: Omit<Receiver, 'branch'>) =>
  receivePack(
    new Request('https://example.org/.git/git-receive-pack', {
      method: 'POST',
      headers: { 'content-type': 'application/x-git-receive-pack-request' },
      body: concat([
        pkt(`${before} ${after} ${MAIN}\0report-status\n`),
        mark(0),
        push,
      ]),
    }),
    { list: () => Promise.resolve([{ name: MAIN, oid: before }]) },
    {
      read: async function* () {
        yield { type: 'commit', bytes: initial }
      },
      reach: () => Promise.resolve([before]),
      pack: () => Promise.resolve(new ReadableStream()),
    },
    { branch: MAIN, ...receiver },
  )

test('receive-pack reports the guarded update the client offered', async () => {
  let visited: unknown
  let result = await receive({
    accept: ({ update }) => {
      visited = update
      return Promise.resolve()
    },
  })
  assertStringIncludes(await result.text(), `ok ${MAIN}`)
  assertEquals(visited, { before, after, name: MAIN })
})

for (
  let reason of ['', 'branch moved']
) {
  test(`receive-pack streams unpack while the ref update ${reason ? 'fails' : 'lands'}`, async () => {
    let time = clock()
    let began = Promise.withResolvers<void>()
    let update = Promise.withResolvers<void>()
    let stamp: string | null = null
    let result = receive({
      accept: async () => {
        began.resolve()
        await update.promise
        stamp = after
      },
      streamAfter: () => ({ ms: 20, clock: time }),
    })
    await began.promise
    await time.advance(20)
    let response = await result
    let body = response.body!.getReader()
    let text = new TextDecoder()
    assertEquals(text.decode((await body.read()).value), '000eunpack ok\n')
    assertEquals(stamp, null)
    if (reason) update.reject(new BadPush(reason))
    else update.resolve()
    assertStringIncludes(
      text.decode((await body.read()).value),
      reason ? `ng ${MAIN} ${reason}` : `ok ${MAIN}`,
    )
    assertEquals(stamp, reason ? null : after)
    assertEquals((await body.read()).done, true)
  })
}

// A space-shaped repository: a root tree holding `apps/`, which holds two
// apps. A push that changes one app carries its tree, `apps/` and the root,
// and names the other app's tree without carrying it.
let tree = (entries: { name: string; mode: string; oid: string }[]) =>
  treeBody(sorted(entries))
let blobOf = async (text: string) => {
  let bytes = encode(text)
  return { bytes, oid: await oid('blob', bytes) }
}
let treeObj = async (
  entries: { name: string; mode: string; oid: string }[],
) => {
  let bytes = tree(entries)
  return { bytes, oid: await oid('tree', bytes) }
}
let space = async (page: string, also?: string) => {
  let a = await blobOf(page)
  let b = await blobOf('other app')
  let appA = await treeObj([{ name: 'index.html', mode: FILE, oid: a.oid }])
  let appB = await treeObj([{ name: 'index.html', mode: FILE, oid: b.oid }])
  let apps = await treeObj([
    { name: 'a', mode: DIR, oid: appA.oid },
    { name: 'b', mode: DIR, oid: also ?? appB.oid },
  ])
  let root = await treeObj([{ name: 'apps', mode: DIR, oid: apps.oid }])
  return { a, b, appA, appB, apps, root }
}
let commitOf = async (tree: string, parents: string[]) => {
  let bytes = commitBody({
    tree,
    parents,
    author,
    committer: author,
    message: 'm',
  })
  return { bytes, oid: await oid('commit', bytes) }
}
let packOf = async (objects: { type: Kind; bytes: Uint8Array }[]) =>
  packed(
    await Promise.all(objects.map(async ({ type, bytes }) =>
      concat([entry(type, bytes.length), await deflate(bytes)])
    )),
    objects.length,
  )

let receiving = async (named?: string) => {
  let was = await space('one')
  let tip = await commitOf(was.root.oid, [])
  let now = await space('two', named)
  let next = await commitOf(now.root.oid, [tip.oid])
  let stored = new Map<string, Obj>([
    [tip.oid, { type: 'commit', bytes: tip.bytes }],
    ...[was.root, was.apps, was.appA, was.appB].map((t) =>
      [t.oid, { type: 'tree', bytes: t.bytes }] as [string, Obj]
    ),
    ...[was.a, was.b].map((b) =>
      [b.oid, { type: 'blob', bytes: b.bytes }] as [string, Obj]
    ),
  ])
  let walked: string[] = []
  let read: string[] = []
  let accepted: Kind[] = []
  let result = await receivePack(
    new Request('https://example.org/.git/git-receive-pack', {
      method: 'POST',
      headers: { 'content-type': 'application/x-git-receive-pack-request' },
      body: concat([
        pkt(`${tip.oid} ${next.oid} ${MAIN}\0report-status\n`),
        mark(0),
        await packOf([
          { type: 'commit', bytes: next.bytes },
          { type: 'tree', bytes: now.root.bytes },
          { type: 'tree', bytes: now.apps.bytes },
          { type: 'tree', bytes: now.appA.bytes },
          { type: 'blob', bytes: now.a.bytes },
        ]),
      ]),
    }),
    { list: () => Promise.resolve([{ name: MAIN, oid: tip.oid }]) },
    {
      read: async function* (ids) {
        for (let id of ids) {
          read.push(id)
          let object = stored.get(id)
          if (!object) throw new Error(`git: no object ${id}`)
          yield object
        }
      },
      snapshots: () => (walked.push('snapshots'), Promise.resolve([])),
      reach: () => (walked.push('reach'), Promise.resolve([tip.oid])),
      pack: () => Promise.resolve(new ReadableStream()),
    },
    {
      branch: MAIN,
      accept: async ({ kind }) => {
        accepted.push((await kind(now.appB.oid))!)
        if (named) accepted.push((await kind(named))!)
      },
    },
  )
  return { text: await result.text(), walked, read, accepted, was, tip }
}

test('receive-pack proves an unchanged subtree from the tree it replaced', async () => {
  let { text, walked, read, accepted, was, tip } = await receiving()
  assertStringIncludes(text, `ok ${MAIN}`)
  assertEquals(walked, [])
  assertEquals(accepted, ['tree'])
  assertEquals(
    read.sort(),
    [tip.oid, was.root.oid, was.apps.oid, was.appA.oid].sort(),
  )
})

test('receive-pack names no object its refs never reached', async () => {
  let stranger = (await blobOf('somebody else')).oid
  let { walked, accepted } = await receiving(stranger)
  assertEquals(walked, ['snapshots', 'reach'])
  assertEquals(accepted, ['tree', undefined])
})

// One push of `objects` from `before` to `after`, reading the store through
// `stored`, each id it reads noted in `read`.
let pushOf = async (
  before: string,
  after: string,
  objects: { type: Kind; bytes: Uint8Array }[],
  stored: Map<string, Obj>,
  read: string[] = [],
  accept: Parameters<typeof receivePack>[3]['accept'] = () => Promise.resolve(),
) =>
  await (await receivePack(
    new Request('https://example.org/.git/git-receive-pack', {
      method: 'POST',
      headers: { 'content-type': 'application/x-git-receive-pack-request' },
      body: concat([
        pkt(`${before} ${after} ${MAIN}\0report-status\n`),
        mark(0),
        await packOf(objects),
      ]),
    }),
    { list: () => Promise.resolve([{ name: MAIN, oid: before }]) },
    {
      read: async function* (ids) {
        for (let id of ids) {
          read.push(id)
          yield stored.get(id)!
        }
      },
      reach: () => Promise.resolve([before]),
      pack: () => Promise.resolve(new ReadableStream()),
    },
    { branch: MAIN, accept },
  )).text()

test('a push reads the trees the push before it carried from memory', async () => {
  let initial = await commitOf((await treeObj([])).oid, [])
  let first = await space('first push')
  let tip = await commitOf(first.root.oid, [initial.oid])
  let second = await space('second push')
  let next = await commitOf(second.root.oid, [tip.oid])
  let stored = new Map<string, Obj>([[initial.oid, {
    type: 'commit',
    bytes: initial.bytes,
  }]])
  let trees = (t: { bytes: Uint8Array }[]) =>
    t.map(({ bytes }) => ({ type: 'tree' as const, bytes }))
  let blobs = (b: { bytes: Uint8Array }[]) =>
    b.map(({ bytes }) => ({ type: 'blob' as const, bytes }))
  assertStringIncludes(
    await pushOf(initial.oid, tip.oid, [
      { type: 'commit', bytes: tip.bytes },
      ...trees([first.root, first.apps, first.appA, first.appB]),
      ...blobs([first.a, first.b]),
    ], stored),
    `ok ${MAIN}`,
  )
  let read: string[] = []
  let kinds: (Kind | undefined)[] = []
  assertStringIncludes(
    await pushOf(
      tip.oid,
      next.oid,
      [
        { type: 'commit', bytes: next.bytes },
        ...trees([second.root, second.apps, second.appA]),
        ...blobs([second.a]),
      ],
      new Map(),
      read,
      async ({ kind }) => void kinds.push(await kind(second.appB.oid)),
    ),
    `ok ${MAIN}`,
  )
  assertEquals([read, kinds], [[], ['tree']])
})

test('a push reads a tree its stored tip names while the walk below goes on', async () => {
  let was = await space('one')
  let tip = await commitOf(was.root.oid, [])
  let now = await space('two')
  let next = await commitOf(now.root.oid, [tip.oid])
  let stored = new Map<string, Obj>([
    [tip.oid, { type: 'commit', bytes: tip.bytes }],
    ...[was.root, was.apps, was.appA, was.appB].map((t) =>
      [t.oid, { type: 'tree', bytes: t.bytes }] as [string, Obj]
    ),
  ])
  // The replaced app's own tree, the walk's last level, answers only once
  // the push has read the two above it.
  let release!: () => void
  let held = new Promise<void>((done) => release = done)
  let got: (Kind | undefined)[] = []
  let text = await (await receivePack(
    new Request('https://example.org/.git/git-receive-pack', {
      method: 'POST',
      headers: { 'content-type': 'application/x-git-receive-pack-request' },
      body: concat([
        pkt(`${tip.oid} ${next.oid} ${MAIN}\0report-status\n`),
        mark(0),
        await packOf([
          { type: 'commit', bytes: next.bytes },
          ...[now.root, now.apps, now.appA].map(({ bytes }) => ({
            type: 'tree' as const,
            bytes,
          })),
          { type: 'blob', bytes: now.a.bytes },
        ]),
      ]),
    }),
    { list: () => Promise.resolve([{ name: MAIN, oid: tip.oid }]) },
    {
      read: async function* (ids) {
        for (let id of ids) {
          if (id == was.appA.oid) await held
          yield stored.get(id)!
        }
      },
      reach: () => Promise.resolve([tip.oid]),
      pack: () => Promise.resolve(new ReadableStream()),
    },
    {
      branch: MAIN,
      accept: async ({ read }) => {
        for (let id of [tip.oid, was.root.oid, was.apps.oid]) {
          got.push((await read(id))?.type)
        }
        release()
      },
    },
  )).text()
  assertStringIncludes(text, `ok ${MAIN}`)
  assertEquals(got, ['commit', 'tree', 'tree'])
})

test('a push reads none of the top trees the advertisement before it read', async () => {
  let was = await space('warmed before')
  let tip = await commitOf(was.root.oid, [])
  let now = await space('warmed after')
  let next = await commitOf(now.root.oid, [tip.oid])
  let stored = new Map<string, Obj>([
    [tip.oid, { type: 'commit', bytes: tip.bytes }],
    ...[was.root, was.apps, was.appA, was.appB].map((t) =>
      [t.oid, { type: 'tree', bytes: t.bytes }] as [string, Obj]
    ),
  ])
  await warm([{ name: MAIN, oid: tip.oid }], {
    read: async function* (ids) {
      for (let id of ids) yield stored.get(id)!
    },
    reach: () => Promise.resolve([]),
    pack: () => Promise.resolve(new ReadableStream()),
  })
  let read: string[] = []
  assertStringIncludes(
    await pushOf(
      tip.oid,
      next.oid,
      [
        { type: 'commit', bytes: next.bytes },
        { type: 'tree', bytes: now.root.bytes },
        { type: 'tree', bytes: now.apps.bytes },
        { type: 'tree', bytes: now.appA.bytes },
        { type: 'blob', bytes: now.a.bytes },
      ],
      stored,
      read,
      async (push) => {
        // What a space push's changes read first: what it replaced.
        for (let id of [tip.oid, was.root.oid, was.apps.oid]) {
          await push.read(id)
        }
      },
    ),
    `ok ${MAIN}`,
  )
  assertEquals(read, [])
})

test('a push that leaves out an empty app directory changes only the app it edited', async () => {
  let was = await space('one')
  let now = await space('two')
  let empty = await treeObj([])
  let apps = await treeObj([
    { name: 'a', mode: DIR, oid: was.appA.oid },
    { name: 'b', mode: DIR, oid: was.appB.oid },
    { name: 'empty', mode: DIR, oid: empty.oid },
  ])
  let root = await treeObj([{ name: 'apps', mode: DIR, oid: apps.oid }])
  let tip = await commitOf(root.oid, [])
  let next = await commitOf(now.root.oid, [tip.oid])
  let stored = new Map<string, Obj>([
    ...[tip, next].map((c) =>
      [c.oid, { type: 'commit', bytes: c.bytes }] as [string, Obj]
    ),
    ...[root, apps, now.root, now.apps].map((t) =>
      [t.oid, { type: 'tree', bytes: t.bytes }] as [string, Obj]
    ),
  ])
  let { changes } = await pushChanges(
    tip.oid,
    next.oid,
    (id) => Promise.resolve(stored.get(id)),
    'apps',
  )
  assertEquals(
    [...changes].map(([slug, [{ tree }]]) => [slug, tree]),
    [['a', now.appA.oid]],
  )
})
