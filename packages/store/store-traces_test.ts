import { assertEquals } from '@std/assert'
import { mint } from '@yaks/graph'
import { test } from '@yaks/testing'
import { storeTraces } from './store-traces.ts'

test('a costly request leaves behind its answer, scoped by it or by the store', async () => {
  let sent: unknown[] = [], behind: (() => Promise<void>)[] = []
  let space: string | null = null
  let traces = storeTraces({
    owner: {},
    package: 'example',
    now: () => 0,
    off: false,
    queue: () => ({ send: (rows) => Promise.resolve(sent.push(rows)) }),
    behind: (work) => void behind.push(work),
    name: () => 'me/app',
    remembered: (key) => key == 'space' ? space : null,
    directory: () => false,
  })
  // Each name has its own hourly quota of automatic traces.
  let costly = (name: string, request?: Request) =>
    traces.run(
      name,
      () => traces.counted(20_000, 0, () => 'SELECT ?'),
      request,
    )
  await costly('unscoped')
  assertEquals(behind.length, 0)
  await costly(
    'by request',
    new Request('http://store/query', { headers: { 'x-yak-space': mint() } }),
  )
  space = mint()
  await costly('by store')
  assertEquals([behind.length, sent.length], [2, 0])
  for (let work of behind) await work()
  assertEquals(sent.length, 2)
})
