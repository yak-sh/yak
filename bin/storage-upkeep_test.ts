import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { excess, records } from './storage-upkeep.ts'

test('storage budgets evict oldest entries first and retain recent entries', () => {
  let entries = [
    { path: 'recent', bytes: 20, at: 50 },
    { path: 'old', bytes: 30, at: 20 },
    { path: 'oldest', bytes: 40, at: 10 },
  ]
  let selected = (budget: number, before: number) =>
    excess(entries, budget, before).map((entry) => entry.path)
  assertEquals(selected(90, 60), [])
  assertEquals(selected(50, 60), ['oldest'])
  assertEquals(selected(10, 40), ['oldest', 'old'])
})

test('records split across chunks come back whole', async () => {
  let chunks = async function* () {
    yield* ['1\t2\t/a', '\nb\0', '3\t4\t/c\0' + '5', '\t6\t/d\0']
  }
  assertEquals(await Array.fromAsync(records(chunks())), [
    '1\t2\t/a\nb',
    '3\t4\t/c',
    '5\t6\t/d',
  ])
})
