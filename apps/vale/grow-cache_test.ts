import { assertEquals } from '@std/assert'
import type { Access, Bundle } from '@yaks/graph'
import { remote, serve } from '@yaks/threads/graph'
import { clock, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { cached } from './grow-cache.ts'

let vocab = loadVocab([])

test('a slow page cache becomes a miss, then later growth can borrow again', async () => {
  let time = clock()
  let { port1, port2 } = new MessageChannel()
  let entered = Promise.withResolvers<void>()
  let delayed = Promise.withResolvers<(Bundle | undefined)[]>()
  let asked: string[] = []
  let page = serve(port1, {
    get: ([eid]: string[]) => {
      asked.push(eid)
      if (eid == 'slow') {
        entered.resolve()
        return delayed.promise
      }
      return [{ entity: { eid } }]
    },
  } as Access)
  let worker = remote(port2, vocab, { clock: time })
  try {
    let result = cached<(string | Bundle | undefined)[]>(
      worker,
      async ({ get }) => {
        let [held] = await get(['slow'])
        let [memo] = await get(['skip'])
        return [held?.entity?.eid ?? 'grown', memo]
      },
    ).catch((error) => ({ error: error.message }))
    await entered.promise
    await time.advance(30000)
    assertEquals(await result, {
      value: ['grown', undefined],
      warning: 'Message request timed out: get',
    })
    delayed.resolve([{ entity: { eid: 'late' } }])
    assertEquals(await cached(worker, ({ get }) => get(['ready'])), {
      value: [{ entity: { eid: 'ready' } }],
    })
    assertEquals(asked, ['slow', 'ready'])
    assertEquals(time.pending(), 0)
  } finally {
    delayed.resolve([])
    worker.close()
    page.close()
    port1.close()
    port2.close()
  }
})
