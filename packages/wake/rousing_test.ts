import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Comp, ReadOpts, Taken } from '@yaks/graph'
import { rousing } from './rousing.ts'
import { store, T0, woken } from './testing.ts'

let iso = (at: number) => new Date(at).toISOString()

let catalogGraph = woken(store())
await catalogGraph.apply([{
  entity: { eid: 'world' },
  wake: { while: [{ match: '.plant', every: '1h' }] },
}])

test('conditional wake catalog is read once while conditions stay authoritative', async () => {
  let g = catalogGraph, catalogs = 0, conditions = 0
  let driver = {
    read: ((q: Taken, opts?: ReadOpts) => {
      if (q == '.wake.while') catalogs++
      else conditions++
      return g.read(q, opts)
    }) as typeof g.read,
    apply: g.apply,
  }
  let run = rousing(driver, { now: () => T0, singleOwner: true }).wrote
  for (let i = 0; i < 10; i++) await run([])
  assertEquals(catalogs, 1)
  assertEquals(conditions, 10)
  let input = await g.apply([{
    entity: { eid: 'fern' },
    plant: { name: 'fern' },
  }])
  let result = await run(input)
  assertEquals(result.roused.length, 1)
  assertEquals(
    ((await g.get(['world']))[0].wake as Comp)?.at,
    iso(T0 + 3_600_000),
  )
})

test('conditional wake catalog follows edits, retargets and deletion', async () => {
  let g = woken(store())
  let run = rousing(g, { now: () => T0, singleOwner: true }).wrote
  await run([])
  let input = await g.apply([
    { entity: { eid: 'fern' }, plant: { name: 'fern' } },
    {
      entity: { eid: 'world' },
      wake: { while: [{ match: '.plant', every: '1h' }] },
    },
  ])
  assertEquals((await run(input)).roused.length, 1)
  input = await g.apply([{
    entity: { eid: 'world' },
    wake: { at: null, while: [{ match: '.plant', every: '30m' }] },
  }])
  assertEquals((await run(input)).roused.length, 1)
  assertEquals(
    ((await g.get(['world']))[0].wake as Comp)?.at,
    iso(T0 + 1_800_000),
  )
  input = await g.apply([{ entity: { eid: 'world' }, $delete: true }])
  assertEquals((await run(input)).roused, [])
})
