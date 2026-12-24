import { line } from '@yaks/query'
import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { directoryPages } from './directory-pages.ts'

test('history continues after narrowing a page to fit the read budget', async () => {
  let eids = Array.from({ length: 7 }, () => mint()).sort()
  let rows = eids.map((eid) => ({ entity: { eid } }))
  let read = (query: string) => {
    let limit = Number(query.match(/\.limit=(\d+)/)?.[1])
    let after = query.match(/\.after=([\w-]+)/)?.[1]
    if (limit > 2) {
      throw new Error('Query page exceeds the Store read budget.')
    }
    let start = after ? eids.indexOf(after) + 1 : 0
    return Promise.resolve(rows.slice(start, start + limit))
  }
  equal(await directoryPages(read, line`.deploy`, 8), rows)
})
