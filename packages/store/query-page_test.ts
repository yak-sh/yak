import { queryMemory } from '@yaks/durable-object'
import { mint } from '@yaks/graph'
import { parse, windowOf } from '@yaks/query/core'
import { equal, test } from '@yaks/testing'
import { sharedReads, subscriptionPages } from './query-page.ts'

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

test('identical reads in flight share one answer, and a different key reads its own', async () => {
  let share = sharedReads()
  let reads = 0
  let read = async (request: Request) => {
    reads++
    await new Promise((r) => setTimeout(r, 1))
    return Response.json([new URL(request.url).search])
  }
  let ask = (key: string, q: string) =>
    share(key, new Request(`http://store/query?q=${q}`), read)
      .then((r) => r.json())
  let answers = await Promise.all([ask('a', 'x'), ask('a', 'x'), ask('b', 'y')])
  equal(answers, [['?q=x'], ['?q=x'], ['?q=y']])
  equal(reads, 2)
  // Settled reads are not kept.
  await ask('a', 'x')
  equal(reads, 3)
})

test('a shared read is cancelled only once every asker lets go', async () => {
  let share = sharedReads()
  let cancelled = false
  let read = (request: Request) =>
    new Promise<Response>((resolve, reject) => {
      request.signal.addEventListener('abort', () => {
        cancelled = true
        reject(request.signal.reason)
      })
      setTimeout(() => resolve(Response.json([1])), 5)
    })
  let one = new AbortController(), two = new AbortController()
  let first = share(
    'k',
    new Request('http://s/q', { signal: one.signal }),
    read,
  )
  let second = share(
    'k',
    new Request('http://s/q', { signal: two.signal }),
    read,
  )
  one.abort()
  await first.catch(() => {})
  equal(cancelled, false)
  equal(await (await second).json(), [1])
})
