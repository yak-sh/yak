/** @jsxImportSource react */
// A board naming other graphs lists their rows among this graph's, and says
// which graph did not answer.
import { test } from '@yaks/testing'
import { faked, until } from '../../testing.ts'
import { assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { applyLocal, cache, config, ent } from '../../live.ts'
import { host } from '../../host_testing.ts'
import { uuid } from '../../types.ts'

// Enter through the registry, as the app does (Board_test.tsx).
await import('../Entity.tsx')
let { BoardList } = await import('./List.tsx')
let { mount } = await import('../mount.ts')

let task = (title: string, num: number, priority: number): Bundle => ({
  entity: { eid: uuid(), num, prefix: 'T' },
  doc: { title },
  task: {},
  filed: { priority },
})

test('a board lists another graph’s row in the queue, linked to its home', async () => {
  let prior = config.host
  config.host = 'browser.test'
  cache.value = {}
  let mine = [task('Sign the lease', 1, 1), task('File the form', 2, 3)]
  let far = task('Answer Pat', 7, 2)
  using _ = faked({
    fetch: () =>
      Promise.resolve(Response.json({
        lists: [[{ ...far, _stores: { entity: 'yaks.app/acme' } }]],
        silent: ['yaks.app/mom'],
        more: [],
      })),
  })
  let wire = host((a) =>
    a.subscribe.includes('.order=queue') ? { bundles: mine } : { bundles: [] }
  )
  let board = uuid()
  applyLocal([
    { eid: board, name: 'entity', comp: { eid: board, num: 100 } },
    {
      eid: board,
      name: 'board',
      comp: {
        query: '.task&.order=queue',
        hosts: [{ host: 'yaks.app', args: { space: 'acme' } }],
      },
    },
  ])
  let mounted = mount(<BoardList e={ent(board)} />)
  let titles = () =>
    [...mounted.root.querySelectorAll('.Row_Title')].map((n) => n.textContent)
  try {
    await until(() => titles().length == 3)
    assertEquals(titles(), ['Sign the lease', 'Answer Pat', 'File the form'])
    let link = [...mounted.root.querySelectorAll('a')]
      .find((a) => a.textContent?.includes('T-7@yaks.app/acme'))!
    assertEquals(
      link.getAttribute('href'),
      `https://yaks.app/manage/acme/tasks?item=${far.entity.eid}`,
    )
    assertEquals(
      mounted.root.querySelector('[role=status]')?.textContent,
      'No answer from yaks.app/mom. Tasks there are missing from this list.',
    )
  } finally {
    mounted.free()
    wire.free()
    cache.value = {}
    config.host = prior
  }
})
