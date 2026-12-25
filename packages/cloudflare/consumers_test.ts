// A Worker whose config stopped naming a queue is detached from it, so its
// next upload is not refused for having no `queue` handler.
import { stripVTControlCharacters } from 'node:util'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { failure } from './builds.ts'
import { consuming, detach } from './consumers.ts'

// As Wrangler prints it, before a build's report rewrites it.
let refused = {
  code: 1,
  output:
    '\x1b[31m✘ [ERROR]\x1b[0m A request to the Cloudflare API (/accounts/a/workers/scripts/yak-git/versions) failed.\n\n  Queue handler is missing. Please see our docs for more information about creating handlers: https://developers.cloudflare.com/queues/configuration/javascript-apis/ [code: 11001]\n',
}

for (let field of ['script_name', 'script', 'service']) {
  test(`a Worker is detached from the queues its config dropped, and no others, by its consumer's ${field}`, async () => {
    let worker = (id: string, name: string) => ({
      consumer_id: id,
      type: 'worker',
      [field]: name,
    })
    let pages = [
      [
        { queue_id: 'q1', queue_name: 'kept', consumers: [worker('c1', 'w')] },
        { queue_id: 'q2', queue_name: 'other', consumers: [worker('c2', 'x')] },
      ],
      [
        {
          queue_id: 'q3',
          queue_name: 'dropped',
          consumers: [
            { consumer_id: 'c3', type: 'http_pull' },
            worker('c4', 'w'),
          ],
        },
        { queue_id: 'q4', queue_name: 'idle' },
      ],
    ]
    let deleted: string[] = []
    let was = globalThis.fetch
    globalThis.fetch = ((input: string, init?: RequestInit) => {
      let url = new URL(input)
      if (init?.method == 'DELETE') {
        deleted.push(url.pathname)
        return Promise.resolve(Response.json({ success: true, result: null }))
      }
      return Promise.resolve(Response.json({
        success: true,
        result: pages[Number(url.searchParams.get('page')) - 1],
        result_info: { total_pages: pages.length },
      }))
    }) as typeof fetch
    try {
      let env = { CF_ACCOUNT: 'a', WORKERS_API: 'https://cf.test' }
      assertEquals(await detach(env, 'w', ['kept'], {}), ['dropped'])
      assertEquals(deleted, ['/accounts/a/queues/q3/consumers/c4'])
    } finally {
      globalThis.fetch = was
    }
  })
}

test('an upload refused for a dropped queue is sent again once it is detached', async () => {
  let run = async (results: typeof refused[], gone: string[]) => {
    let steps = 0, released = 0
    let { code } = await consuming(
      () => Promise.resolve(results[steps++]),
      () => Promise.resolve((released++, gone)),
      () => {},
    )
    return { code, steps, released }
  }
  let ok = { code: 0, output: '' }
  let broken = { code: 1, output: 'Uncaught ReferenceError [code: 10021]' }
  assertEquals(await run([refused, ok], ['q']), {
    code: 0,
    steps: 2,
    released: 1,
  })
  // The config still names the queue, so the missing handler is a mistake.
  assertEquals(await run([refused], []), { code: 1, steps: 1, released: 1 })
  assertEquals(await run([broken], ['q']), { code: 1, steps: 1, released: 0 })
  assertEquals(await run([ok], ['q']), { code: 0, steps: 1, released: 0 })
})

test("the tracker's wording of the refusal is this same output, rewritten", () => {
  let plain = stripVTControlCharacters(refused.output)
  let { reason } = failure(plain.split('\n'))
  assertEquals(reason.endsWith('[code 11001]'), true, reason)
})
