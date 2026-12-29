import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { streamer, wanted } from './stream.ts'

test('chunk selection accepts a game’s chunk size and negative coordinates', () => {
  let chunks = wanted(32, -16, -16, 1, () => undefined)
  assertEquals(chunks, [{ ci: -1, ck: -1, lod: 0, d: 0 }])
  assertEquals(wanted(32, -16, -16, 1, () => undefined, 8), [])
})

test('detail and sight retain drawn chunks through their hysteresis margin', () => {
  // Chunk (2, 0) lies 43 m off, just past the first ring.
  let fresh = wanted(32, 21, 16, 110, () => undefined)
  let kept = wanted(32, 21, 16, 110, () => 0)
  assertEquals(fresh.find((c) => c.ci == 2 && c.ck == 0)?.lod, 1)
  assertEquals(kept.find((c) => c.ci == 2 && c.ck == 0)?.lod, 0)
  let old = wanted(32, 21, 16, 40, () => 0)
  assert(old.some((c) => c.d >= 40 && c.d < 46))
  assert(old.every((c) => c.d < 46))
  assert(fresh.every((c, i) => !i || fresh[i - 1].d <= c.d))
})

test('a stale chunk stays drawn until its replacement is ready', async () => {
  let made = 0, dropped: number[] = []
  let later: ((n: number) => void)[] = []
  let hold = false
  let s = streamer<number, number>({
    size: 16,
    capacity: 1,
    first: 1,
    view: () => [8, 8, 1],
    make: () =>
      hold ? new Promise((done) => later.push(done)) : Promise.resolve(++made),
    prepare: (n) => ({
      ready: Promise.resolve(),
      show: (was) => {
        if (was != null) dropped.push(was)
        return n
      },
      release: () => {},
    }),
    drop: (n) => dropped.push(n),
  })
  await s.near()
  for (let i = 0; s.pending && i < 50; i++) await Promise.resolve()
  // Coarse first, to cover the ground, then as fine as wanted.
  assertEquals([[...s.drawn()], dropped, s.chunks], [[2], [1], [1, 0, 0]])
  hold = true
  s.refresh()
  assertEquals([...s.drawn()], [2])
  later[0](9)
  for (let i = 0; [...s.drawn()][0] != 9 && i < 50; i++) await Promise.resolve()
  assertEquals([[...s.drawn()], dropped], [[9], [1, 2]])
  s.dispose()
  assertEquals(dropped, [1, 2, 9])
})

test('nearer rings draw fewer chunks finely and cover the same ground', () => {
  let of = (rings?: number[]) =>
    wanted(16, 8, 8, 70, () => undefined, undefined, rings)
  let usual = of(), near = of([16, 40])
  let cells = (list: typeof usual) => list.map((c) => `${c.ci} ${c.ck}`).sort()
  assertEquals(cells(near), cells(usual))
  let fine = (list: typeof usual) => list.filter((c) => c.lod == 0)
  assertEquals(fine(near).every((c) => c.d < 16), true)
  assertEquals(fine(near).length < fine(usual).length, true)
})
