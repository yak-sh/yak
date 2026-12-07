// The branch, and the step that moves it: a manifest landed as a commit, the
// ref patched onto it, the caller's own row written in the same batch — and
// the same step reached through the plugin, where a release row is what wakes
// it. Constants: ./testing.ts.

import { address, encode } from '@yaks/blob'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Bundle, Comp } from '@yaks/graph'
import { CORE_URI, type VocabDoc } from '@yaks/vocab'
import { commits } from './plugin.ts'
import { commitOnto, prepareCommit, refAt, type Repo } from './refs.ts'
import { refEid } from './comp.ts'
import { MAIN } from './http.ts'
import { AUTHOR, COMMITTER, file, fixture, HELLO, X } from './testing.ts'

let APP = 'a0000000-0000-4000-8000-00000000000a'

let comp = (b: Bundle, name: string): Comp => (b[name] ?? {}) as Comp

// A host's own two words: what a release is, and what it says once committed —
// the pair @yaks/git deliberately does not spell (`deploy` and `commit{target}`
// on yaks.app).
let hostDoc: VocabDoc = {
  $vocabulary: { [CORE_URI]: true },
  title: 'host',
  $defs: {
    release: {
      component: true,
      type: 'object',
      properties: { files: { type: 'string' } },
    },
    made: {
      component: true,
      type: 'object',
      properties: {
        release: { type: 'string', ref: 'entity', death: 'cascade' },
      },
    },
  },
}

let landing = (repo: Repo, files: Record<string, string>, message: string) => ({
  repo,
  app: APP,
  files,
  author: AUTHOR,
  committer: COMMITTER,
  message,
})

test('a manifest lands as a commit and the branch follows it', async () => {
  let { g, bytes } = fixture()
  let repo: Repo = { refs: g, objects: g, bytes }

  let one = await commitOnto(
    repo,
    landing(repo, { 'a.txt': file(bytes, HELLO) }, 'one\n'),
  )
  assertEquals(await refAt(g, APP), one.oid)

  // The parent is read from the ref, never carried: the second landing knows
  // nothing of the first.
  let two = await commitOnto(
    repo,
    landing(repo, { 'a.txt': file(bytes, X) }, 'two\n'),
  )
  assertEquals(await refAt(g, APP), two.oid)
  let follows = await g.read(line`.parent&.edge.from=${two.oid}`)
  assertEquals(follows.map((e) => String(comp(e, 'edge').to)), [one.oid])

  // One row per branch, patched — not a second row nobody notices is stale.
  let [row] = await g.read(line`.entity.eid=${refEid(APP, MAIN)}`)
  assertEquals(comp(row, 'ref').name, MAIN)
})

test('what the caller says about a commit rides the same batch', async () => {
  let { g, bytes } = fixture({ docs: [hostDoc] })
  let repo: Repo = { refs: g, objects: g, bytes }
  let release = 'b0000000-0000-4000-8000-00000000000b'

  let made = await commitOnto(repo, {
    ...landing(repo, { 'a.txt': file(bytes, HELLO) }, 'one\n'),
    beside: (oids) => [{ entity: { eid: oids.oid }, made: { release } }],
  })
  let [row] = await g.read(line`.made.release=${release}`)
  assertEquals(row.entity.eid, made.oid)
})

test('the plugin commits a release, and commits it once', async () => {
  let seen: Bundle[] = []
  let g!: ReturnType<typeof fixture>['g']
  let bytes!: ReturnType<typeof fixture>['bytes']
  let plugin = commits({
    comp: 'release',
    of: async (b) => {
      seen.push(b)
      // Already committed? The host's own question, asked its own way.
      if ((await g.read(line`.made.release=${b.entity.eid}`)).length) {
        return null
      }
      return {
        ...landing({ refs: g, objects: g, bytes }, {
          'a.txt': file(bytes, HELLO),
        }, 'one\n'),
        beside: (oids) => [
          { entity: { eid: oids.oid }, made: { release: b.entity.eid } },
        ],
      }
    },
  })
  let made = fixture({ docs: [hostDoc], plugins: [plugin] })
  g = made.g
  bytes = made.bytes

  let release = 'b0000000-0000-4000-8000-00000000000b'
  await g.apply([{ entity: { eid: release }, release: { files: '{}' } }])
  let head = await refAt(g, APP)
  assert(head, 'the branch stands at a commit')
  assertEquals((await g.read('.made')).map((r) => r.entity.eid), [head])

  // A second touch of the same release makes no second commit: the plugin
  // asked, and the host said there was nothing to commit. The touch changes
  // the row, since a write that changes nothing reaches no plugin at all.
  await g.apply([{ entity: { eid: release }, release: { files: '{"a":1}' } }])
  assertEquals(await refAt(g, APP), head)
  assertEquals((await g.read('.made')).length, 1)
  assert(seen.length > 1, 'the second write reached the plugin')
})

test('a commit over bytes in hand reads none back and publishes once they land', async () => {
  let { g, bytes } = fixture()
  let body = encode(HELLO)
  let sha = address(HELLO)
  let order: string[] = []
  let land = () => {}
  let kept = new Promise<void>((done) => land = done).then(() => {
    bytes.put(sha, body)
    order.push('kept')
  })
  let reads = 0
  let objects = {
    read: (q: Parameters<typeof g.read>[0]) => (reads++, g.read(q)),
    apply: (rows: Bundle[]) => (order.push('apply'), g.apply(rows)),
  } as typeof g
  let l = { files: { 'a.txt': sha }, author: AUTHOR, committer: COMMITTER }
  let made = prepareCommit(
    { objects, bytes },
    { ...l, message: 'one\n' },
    null,
    { held: new Map([[sha, body]]), kept },
  )
  await new Promise((tick) => setTimeout(tick, 10))
  assertEquals(order, [])
  land()
  let { commit } = await made
  assertEquals(order, ['kept', 'apply'])
  assertEquals(bytes.reads(), 0)
  // No graph read: the batch writes its rows, and the graph drops any it holds.
  assertEquals(reads, 0)
  let rows = await g.read('.gitobj')
  let again = await prepareCommit(
    { objects, bytes },
    { ...l, message: 'one\n' },
    null,
    {
      held: new Map([[sha, body]]),
      kept: Promise.resolve(),
    },
  )
  assertEquals(again.commit, commit)
  assertEquals(await g.read('.gitobj'), rows)

  // The same commit as one made over bytes the store already held.
  let other = fixture()
  file(other.bytes, HELLO)
  let stored = await prepareCommit({ objects: other.g, bytes: other.bytes }, {
    ...l,
    message: 'one\n',
  }, null)
  assertEquals(commit, stored.commit)
})
