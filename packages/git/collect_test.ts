// Collecting objects nothing standing reaches, over a graph and a bucket in
// memory.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { type Blobs, bucketObjects, type Objects as Bucket } from '@yaks/blob'
import { purgeEntities } from '@yaks/graph/trash'
import { line } from '@yaks/query'
import { memoryBucket } from '../blob/testing.ts'
import {
  collect,
  type Collecting,
  reached,
  savedWalk,
  walked,
} from './collect.ts'
import { index, type Writes } from './index.ts'
import { objects } from './objects.ts'
import { DIR, FILE, treeBody } from './tree.ts'
import { AUTHOR, COMMITTER, file, fixture } from './testing.ts'

let DAY = 86_400_000
let PREFIX = 'git/'

let setup = async (over: (bucket: Bucket) => Partial<Bucket> = () => ({})) => {
  let now = Date.parse('2026-12-24T00:00:00Z')
  let { g, bytes: files } = fixture()
  let raw = bucketObjects(memoryBucket(() => now).bucket)
  let bucket = { ...raw, ...over(raw) }
  let bytes: Blobs = {
    has: async (sha) => await raw.has(PREFIX + sha) || await files.has(sha),
    get: async (sha) =>
      await raw.read(PREFIX + sha) ?? await files.get(sha) ?? undefined,
    put: (sha, body) => raw.put(PREFIX + sha, body as Uint8Array<ArrayBuffer>),
  }
  let release = async (
    content: Record<string, string>,
    message: string,
    { buffered = false, into = g as Writes } = {},
  ) => {
    let git = index(into, bytes, buffered)
    let tree = await git.files(
      Object.fromEntries(
        Object.entries(content).map((
          [path, text],
        ) => [path, file(files, text)]),
      ),
    )
    let { oid } = await git.commit({
      tree,
      author: AUTHOR,
      committer: COMMITTER,
      message,
    })
    await git.flush()
    return oid
  }
  let from = objects(g, bytes)
  let at: Collecting = {
    objects: g,
    // A reader of its own each time, as each sweep has.
    from: { read: (oids) => objects(g, bytes).read(oids) },
    bucket,
    prefix: PREFIX,
    keys: ({ oid, oid256, type, sha }) =>
      type == 'blob' ? [] : [
        PREFIX + sha,
        ...oid256 && type == 'tree' ? [PREFIX + oid256] : [],
        ...type == 'commit' ? [`${PREFIX}manifest-${oid}`] : [],
      ],
    purge: async (eids) => await purgeEntities(g, eids),
  }
  let kept = await release({ 'a.txt': 'shared', 'b/k.txt': 'kept' }, 'kept')
  let alone = await raw.list(PREFIX)
  let gone = await release({ 'a.txt': 'shared', 'c/g.txt': 'gone' }, 'gone')
  await raw.put(`${PREFIX}manifest-${gone}`, new Uint8Array([1]))
  return {
    g,
    raw,
    at,
    kept,
    alone,
    gone,
    release,
    reach: (oid: string) => from.reach([oid]),
    whole: async (oid: string) => {
      let fresh = objects(g, bytes)
      let oids = await fresh.reach([oid])
      return (await Array.fromAsync(fresh.read(oids))).length
    },
    later: (ms: number) => now += ms,
    pass: (owed: string[] = [], commits = [kept]) =>
      reached(at.from, { commits, trees: [] }).then((standing) =>
        collect(at, { standing, owed, now, wait: DAY })
      ),
  }
}

test('what only an erased history reached goes, bytes and rows, and the rest stays whole', async () => {
  let t = await setup()
  let before = await t.whole(t.kept)
  let shared = new Set(await t.reach(t.kept))
  let mine = (await t.reach(t.gone)).filter((oid) => !shared.has(oid))
  let first = await t.pass([t.gone])
  assertEquals([first.marked, first.removed], [mine.length, 0])
  // Nothing goes before the wait is over.
  t.later(DAY / 2)
  assertEquals((await t.pass()).removed, 0)
  assertEquals(await t.whole(t.gone) > 0, true)
  t.later(DAY)
  await t.pass()
  assertEquals(await t.raw.list(PREFIX), t.alone)
  t.later(DAY)
  assertEquals((await t.pass()).removed, mine.length)
  assertEquals(await t.g.read(line`.unreached`), [])
  assertEquals(await t.g.read(line`.gitobj&.entity.eid=${mine}`), [])
  assertEquals(await t.g.read(line`.key.of=${mine}`), [])
  assertEquals(await t.whole(t.kept), before)
})

test('an object named again before its removal is kept', async () => {
  let t = await setup()
  await t.pass([t.gone])
  t.later(DAY)
  let out = await t.pass([], [t.kept, t.gone])
  assert(out.cleared > 0)
  assertEquals([out.removed, await t.g.read(line`.unreached`)], [0, []])
  assert(await t.whole(t.gone))
})

let GONE = { 'a.txt': 'shared', 'c/g.txt': 'gone' }

// No later pass is told of the write, as when its ref has yet to move: the
// write alone keeps the object.
for (let buffered of [false, true]) {
  let how = buffered ? 'in a batch' : 'one at a time'
  for (let passes of [0, 1]) {
    let stage = passes ? 'emptied' : 'marked'
    test(`an object ${stage} and written again ${how} is kept`, async () => {
      let t = await setup()
      await t.pass([t.gone])
      for (let i = 0; i < passes; i++) {
        t.later(DAY)
        await t.pass()
      }
      assertEquals(await t.release(GONE, 'gone', { buffered }), t.gone)
      for (let i = 0; i < 3; i++) {
        t.later(DAY)
        await t.pass()
      }
      assert(await t.whole(t.gone))
    })
  }

  test(`an object written ${how} as its bytes are deleted keeps them`, async () => {
    let writing: (() => Promise<unknown>) | undefined
    let t = await setup((raw) => ({
      delete: async (keys) => {
        let write = writing
        writing = undefined
        await write?.()
        await raw.delete(keys)
      },
    }))
    await t.pass([t.gone])
    t.later(DAY)
    writing = () => t.release(GONE, 'gone', { buffered })
    await t.pass()
    assertEquals(writing, undefined)
    assert(await t.whole(t.gone))
  })

  test(`an object stored ${how} before its bytes go and named after keeps them`, async () => {
    let deleting: (() => Promise<unknown>) | undefined
    let t = await setup((raw) => ({
      delete: async (keys) => {
        let write = deleting
        deleting = undefined
        await write?.()
        await raw.delete(keys)
      },
    }))
    await t.pass([t.gone])
    t.later(DAY)
    // The writer's bytes are stored as the removal runs; its rows wait for
    // the removal to end.
    let ended = Promise.withResolvers<void>()
    let stored = Promise.withResolvers<void>()
    let into: Writes = {
      read: t.g.read,
      apply: async (rows) => {
        stored.resolve()
        await ended.promise
        return await t.g.apply(rows)
      },
    }
    let write: Promise<unknown> | undefined
    deleting = () => {
      write = t.release(GONE, 'gone', { buffered, into })
      return stored.promise
    }
    await t.pass()
    ended.resolve()
    await write
    assert(await t.whole(t.gone))
  })
}

test('a removal the bucket cut off finishes on the next pass', async () => {
  let down = true
  let t = await setup((raw) => ({
    delete: (keys) =>
      down ? Promise.reject(new Error('the bucket is down')) : raw.delete(keys),
  }))
  await t.pass([t.gone])
  t.later(DAY)
  await assertRejects(() => t.pass(), Error, 'the bucket is down')
  down = false
  await t.pass()
  assertEquals(await t.raw.list(PREFIX), t.alone)
  t.later(DAY)
  assert((await t.pass()).removed > 0)
  assertEquals(await t.g.read(line`.unreached`), [])
})

test('a standing history that cannot be read whole stops the pass', async () => {
  let t = await setup()
  await t.pass([t.gone])
  t.later(DAY)
  await assertRejects(() => t.pass([], [t.kept, 'f'.repeat(40)]))
  assert(await t.whole(t.gone))
})

test('a walk cut off goes on from where it was saved, for what was owed when it began', async () => {
  let t = await setup()
  let read: string[] = []
  let from = {
    read: (oids: string[]) => (read.push(...oids), t.at.from.read(oids)),
  }
  let saved = savedWalk(t.raw, 'walk')
  let commits = [t.kept]
  let run = (owed: string[]) =>
    walked(from, saved, {
      owed,
      roots: () => Promise.resolve({ commits, trees: [] }),
      spent: () => true,
    })
  assertEquals((await run(['first'])).more, true)
  // What comes to stand part way is walked too.
  commits = [t.kept, t.gone]
  let runs = 1
  for (;;) {
    let { walk, more } = await run(['later'])
    runs++
    if (more) continue
    assertEquals(walk.owed, ['first'])
    assertEquals(
      new Map([...walk.found].sort()),
      new Map([
        ...await reached(t.at.from, { commits, trees: [] }),
      ].sort()),
    )
    break
  }
  assert(runs > 2)
  assertEquals(read.length, new Set(read).size)
})

test('a walk that cannot read an object names it', async () => {
  let t = await setup()
  let from = {
    read: async function* (oids: string[]) {
      for await (let object of t.at.from.read(oids)) {
        yield object.type == 'tree'
          ? { ...object, bytes: new Uint8Array([1, 2]) }
          : object
      }
    },
  }
  await assertRejects(
    () => reached(from, { commits: [t.kept], trees: [] }),
    Error,
    'stored as a tree of 2 bytes',
  )
})

test('a walk follows a tree entry stored with an empty name', async () => {
  let [top, app, blob] = ['a', 'b', 'c'].map((c) => c.repeat(40))
  let trees: Record<string, Uint8Array<ArrayBuffer>> = {
    [top]: treeBody([{ mode: DIR, name: '', oid: app }]),
    [app]: treeBody([{ mode: FILE, name: 'a.txt', oid: blob }]),
  }
  let from = {
    read: async function* (oids: string[]) {
      for (let oid of oids) yield { type: 'tree' as const, bytes: trees[oid] }
    },
  }
  assertEquals(
    [...(await reached(from, { commits: [], trees: [top] })).keys()].sort(),
    [top, app, blob],
  )
})
