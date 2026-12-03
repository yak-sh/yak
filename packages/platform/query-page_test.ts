import { queryMemory } from '@yaks/durable-object'
import { mint } from '@yaks/graph'
import { parse, windowOf } from '@yaks/query/core'
import { equal, test } from '@yaks/testing'
import { subscriptionPages } from './query-page.ts'

test('an oversized subscription reads smaller windows past the last entity', async () => {
  let connection = {}
  let memory = queryMemory(() => connection, (response) => response, {
    page: 2500,
    store: 5000,
  })
  let read = subscriptionPages(memory, () => 1)
  let rows = Array.from({ length: 6 }, () => ({ entity: { eid: mint() } }))
  let pages: number[] = []
  let result = await read(parse('.entity&.limit=5'), (query) => {
    let { limit, after } = windowOf(
      typeof query == 'string' ? parse(query) : query,
    )
    let start = rows.findIndex((row) => row.entity.eid == after) + 1
    pages.push(limit!)
    return memory.value((spend) => {
      let selected = rows.slice(start, start + limit!)
      for (let [i] of selected.entries()) spend(1000, i)
      return selected
    }, {})
  })
  equal(pages, [5, 2, 2, 1])
  equal(result, rows.slice(0, 5))
})
