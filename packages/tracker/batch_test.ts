// Occurrences grouped together leave what grouping them one by one leaves,
// whoever else is grouping them and however often a batch is replayed.
import { equal, ok, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { fixture } from './fixture_test.ts'
import { group, groupAll, trim } from './group.ts'
import { capture } from './report.ts'
import { comp } from './model.ts'

let app = crypto.randomUUID(), other = crypto.randomUUID()
let a = 'a'.repeat(40), b = 'b'.repeat(40)
let occurrence = (n: number, commit = a, scope = app): Bundle => {
  let error = new TypeError('missing row 42')
  error.stack = `TypeError: missing row 42\n at find (file:///srv/a.ts:${n}:2)`
  let [row] = capture(error, {
    sink: () => {},
    eid: String(n),
    at: `2026-10-02T00:00:${String(n).padStart(2, '0')}Z`,
    commit,
    during: { app: scope, kind: 'call' },
  })
  return { ...row, error: { ...comp(row, 'error'), hits: n } }
}
let range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)
let ids = (rows: Bundle[]) => rows.map((row) => row.entity.eid)
let seeded = async (rows: Bundle[]) => {
  let g = fixture()
  await g.apply(rows, { trusted: true })
  return g
}
type G = Awaited<ReturnType<typeof seeded>>
let hits = async (g: G) => comp((await g.read('.bug *'))[0], 'bug').hits

// What grouping decided, apart from who wrote it and when.
let kept = async (g: G) =>
  (await g.read('.bug|.error * .order=entity.eid')).map((
    { entity, error, bug, exception, resolved, regressed },
  ) => ({
    eid: entity.eid,
    error,
    bug,
    frames: comp({ entity, exception } as Bundle, 'exception').frames,
    resolved: !!resolved,
    regressed: comp({ entity, regressed } as Bundle, 'regressed').error,
  }))

// A bug resolved after its first occurrences, then a batch of delayed ones,
// ones of the release already seen, a new release that reopens it, more of
// that, and another app's.
let story = async (join: (g: G, eids: string[]) => Promise<unknown>) => {
  let g = await seeded([occurrence(1), occurrence(2)])
  await group(g, '1')
  await group(g, '2')
  let [bug] = await g.read('.bug')
  await g.apply([{
    entity: bug.entity,
    resolved: { at: '2026-10-02T00:00:05.000Z' },
  }], { trusted: true })
  let rows = [
    occurrence(4),
    occurrence(6),
    occurrence(7, b),
    occurrence(8, b),
    occurrence(9, a, other),
  ]
  await g.apply(rows, { trusted: true })
  return { g, eids: ids(rows), join: () => join(g, ids(rows)) }
}
let single = await story(async (g, eids) => {
  for (let eid of eids) await group(g, eid)
})
let batched = await story((g, eids) => groupAll(g, eids))
await single.join()
test('a batch leaves the bugs, receipts and reopening that one at a time leaves', async () => {
  await batched.join()
  let now = await kept(batched.g)
  equal(now, await kept(single.g))
  equal(now.filter((r) => r.bug).map((r) => r.regressed).filter(Boolean), ['7'])
})

// A delayed occurrence from before the resolution, of the release the next
// one names: nothing stored says so, only the batch.
let within = await seeded([occurrence(1)])
await group(within, '1')
let [closed] = await within.read('.bug')
await within.apply([
  {
    entity: closed.entity,
    resolved: { at: '2026-10-02T00:00:05.000Z' },
  },
  occurrence(4, b),
  occurrence(6, b),
], { trusted: true })
test('a release seen before the resolution earlier in the batch does not reopen the bug', async () => {
  await groupAll(within, ['4', '6'])
  let [bug] = await within.read('.bug *')
  ok(bug.resolved && !bug.regressed)
})

let crowd = range(1, 12).map((n) => occurrence(n))
let sum = crowd.reduce((n, row) => n + Number(comp(row, 'error').hits), 0)
let raced = await seeded(crowd)
test('overlapping concurrent batches count each occurrence once', async () => {
  await Promise.all([
    groupAll(raced, ids(crowd.slice(0, 8))),
    groupAll(raced, ids(crowd.slice(4))),
    group(raced, '6'),
  ])
  equal(await hits(raced), sum)
  equal(await raced.read('.error !error.bug'), [])
})

// Each release's first occurrence is kept beyond the newest three.
let releases = crowd.map((row, i) => ({
  ...row,
  error: { ...comp(row, 'error'), commit: i < 5 ? a : b },
}))
let retaining = async (size: number) => {
  let g = await seeded(releases)
  for (let i = 0; i < releases.length; i += size) {
    let bugs = await groupAll(g, ids(releases.slice(i, i + size)))
    for (let bug of bugs) await trim(g, bug, 3)
  }
  return { hits: await hits(g), kept: ids(await g.read('.error')).sort() }
}
let alone = await retaining(1), batches = await retaining(4)
test('retention keeps the same occurrences and count however they are batched', () => {
  equal(batches, alone)
  equal(batches, { hits: sum, kept: ['1', '10', '11', '12', '6'] })
})

let moving = await seeded([occurrence(1), occurrence(2), occurrence(3)])
test('without a resolver a bug moves to where its latest occurrence broke', async () => {
  await groupAll(moving, ['1'], undefined, true)
  await groupAll(moving, ['2', '3'], undefined, true)
  let [bug] = await moving.read('.bug *')
  ok(String(comp(bug, 'bug').spot).includes('a.ts:3'))
})

let replayed = await seeded(crowd)
await groupAll(replayed, ids(crowd))
let before = await kept(replayed)
test('a replayed batch changes nothing and names no bug', async () => {
  equal(await groupAll(replayed, [...ids(crowd), '1']), [])
  equal(await kept(replayed), before)
})
