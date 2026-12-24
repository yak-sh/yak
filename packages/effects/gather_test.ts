// A gathered handler over the pool: runs that start together share a call,
// and each still ends by itself.
import { equal, test } from '@yaks/testing'
import { type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { gathered } from './gather.ts'
import { effects } from './registry.ts'
import { pooledBlog } from './testing.ts'

let rig = async (bad?: string, most?: number) => {
  let calls: string[][] = [], errors: unknown[] = [], told: unknown[] = []
  let fx = effects(pooledBlog, {
    singleOwner: true,
    defer: true,
    max: 4,
    backoff: () => 60_000,
    report: (e) => void errors.push(e),
    write: (b) => g.apply(b, { trusted: true }),
  })
  let g = graph({ storage: ram(pooledBlog), vocab: pooledBlog, plugins: [fx] })
  fx.handle({
    post_note: gathered((events) => {
      let eids = events.map((e) => e.entity.eid)
      calls.push(eids)
      if (bad && eids.includes(bad)) throw Error(`cannot take ${bad}`)
      if (eids.length > most!) throw Error('too many at once')
    }, { report: (e) => void told.push(e) }),
  })
  await g.apply(
    ['a', 'b', 'c', 'd'].map((eid) => ({ entity: { eid }, post: {} })),
  )
  return { calls, errors, told, fx, g }
}

let whole = await rig()
test('runs a pass starts together are handled in one call and all end', async () => {
  await whole.fx.work(whole.g)
  equal(whole.calls.map((c) => c.toSorted()), [['a', 'b', 'c', 'd']])
  equal(await whole.g.read('.effect'), [])
})

let mixed = await rig('b')
test('one event a gathered call cannot take leaves only its own run owed', async () => {
  await mixed.fx.work(mixed.g, undefined, { passes: 1 })
  let left = (await mixed.g.read('.effect')).map((b) => b.effect as Comp)
  equal(left.map((r) => [r.target, r.attempts]), [['b', 1]])
  equal([mixed.errors.length, mixed.told.length], [1, 0])
})

let split = await rig(undefined, 1)
test('a gathered failure its runs recover from alone is still reported', async () => {
  await split.fx.work(split.g)
  equal(await split.g.read('.effect'), [])
  equal([split.errors.length, split.told.length], [0, 1])
})
