import { queryMemory } from '@yaks/durable-object'
import { mint } from '@yaks/graph'
import { parse, windowOf } from '@yaks/query/core'
import { equal, test } from '@yaks/testing'
import { subscriptionPages } from './query-page.ts'

// A subscription over `count` rows of 1000 estimated bytes each, read under a
// page budget of 2500: the windows it read and the rows it answered.
let subscribed = async (line: string, count: number) => {
  let connection = {}
  let memory = queryMemory(() => connection, (response) => response, {
    page: 2500,
    store: 5000,
  })
  let read = subscriptionPages(memory, () => 1)
  let rows = Array.from({ length: count }, () => ({ entity: { eid: mint() } }))
  let pages: number[] = []
  let result = await read(parse(line), (query) => {
    let { limit = Infinity, after } = windowOf(
      typeof query == 'string' ? parse(query) : query,
    )
    let start = rows.findIndex((row) => row.entity.eid == after) + 1
    pages.push(limit)
    return memory.value((spend) => {
      let selected = rows.slice(start, start + limit)
      for (let [i] of selected.entries()) spend(1000, i)
      return selected
    }, {})
  })
  return { pages, result, rows }
}

test('an oversized subscription reads smaller windows past the last entity', async () => {
  let { pages, result, rows } = await subscribed('.entity&.limit=5', 6)
  equal(pages, [5, 2, 2, 1])
  equal(result, rows.slice(0, 5))
})

test('an oversized subscription without a limit reads every match in windows', async () => {
  let { pages, result, rows } = await subscribed('.entity', 5)
  equal(pages, [Infinity, 2, 2, 2])
  equal(result, rows)
})
