import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { CHECKS, countBuild, DAILY, PER_SOURCE } from './newcomer-builds.ts'

// A day's openings over rows held in memory, each from an address of its own
// unless it names one: whether each got in, and the letters written.
let day = () => {
  let rows = new Map<string, Bundle>()
  let get = (ids: string[]) => ids.flatMap((id) => rows.get(id) ?? [])
  let n = 0
  return {
    open: async (check = false, source = `address-${n++}`) => {
      let counted = await countBuild({ get }, '2026-12-28', {
        source,
        check,
      }, [])
      for (let b of counted.rows) rows.set(b.entity.eid, b)
      return {
        admitted: counted.admitted,
        letters: counted.rows.filter((b) => b.deliver).length,
      }
    },
  }
}
let times = async <T>(n: number, f: () => Promise<T>) => {
  let all: T[] = []
  while (all.length < n) all.push(await f())
  return all
}
let IN = { admitted: true, letters: 0 }
let OUT = { admitted: false, letters: 0 }

test("checks stop at their own cap, quietly, and take no visitor's place", async () => {
  let { open } = day()
  equal((await times(CHECKS, () => open(true))).every((o) => o.admitted), true)
  equal(await open(true), OUT)
  equal(await times(DAILY, () => open()), Array(DAILY).fill(IN))
})

test("the first visitor the day's cap turns away writes the day's one letter", async () => {
  let { open } = day()
  await times(DAILY, () => open())
  equal(await open(), { admitted: false, letters: 1 })
  equal(await open(), OUT)
  equal(await open(true), IN)
})

test('an address past its own builds is turned away without a letter', async () => {
  let { open } = day()
  await times(PER_SOURCE, () => open(false, 'one'))
  equal(await open(false, 'one'), OUT)
  equal(await open(), IN)
})
