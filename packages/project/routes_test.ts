// What a board's page is told other graphs hold, and how often asking them
// wakes them.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { type Hosted, routes } from './routes.ts'

test('a board’s hosts answer once for many views, and a silent one is named', async () => {
  let now = 0, asked: string[] = []
  let hosts = [{ host: 'far.test' }, { host: 'gone.test' }]
  let [route] = routes({
    vocab: loadVocab([]),
    clock: { now: () => now, after: () => () => {} },
    graph: {
      get: () => [{
        entity: { eid: 'b' },
        board: { query: '.task&.order=queue', hosts },
      }],
    },
    remote: (_name, _args, options) => {
      let { host } = new URL(options!.url!)
      asked.push(host)
      return host == 'gone.test'
        ? Promise.reject(new Error('503'))
        : Promise.resolve([{ entity: { eid: 'r' }, task: {} } as Bundle])
    },
  })
  let view = async (): Promise<Hosted> =>
    await (await route.handle(
      new Request('http://box.test/board/hosts?board=b'),
    ))
      .json()
  let [first] = await Promise.all([view(), view()])
  equal(first.lists.map((rows) => rows.map((r) => r.entity.eid)), [['r'], []])
  equal(first.silent, ['gone.test'])
  equal(asked, ['far.test', 'gone.test'])
  now = 2 * 60_000
  await view()
  equal(asked.slice(2), ['gone.test'])
  now = 6 * 60_000
  await view()
  equal(asked.slice(3), ['far.test', 'gone.test'])
})
