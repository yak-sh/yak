import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { readConversation } from './operator-read-browser.ts'

let at = '/manage/checks/operator?talk=example'
let active = () => new AbortController().signal

test('a timed-out conversation body is retried under the same first request id', async () => {
  let attempts: Headers[] = []
  let waits: number[] = []
  let answer = await readConversation(at, 'The conversation', active(), {
    fetch: (_, init) => {
      attempts.push(new Headers(init?.headers))
      if (attempts.length == 1) {
        return Promise.resolve(
          new Response(
            new ReadableStream({
              pull: (stream) =>
                stream.error(
                  new DOMException('signal timed out', 'TimeoutError'),
                ),
            }),
          ),
        )
      }
      return Promise.resolve(Response.json({ html: 'The new lines' }))
    },
    wait: (ms) => {
      waits.push(ms)
      return Promise.resolve()
    },
  })
  equal(answer, { html: 'The new lines' })
  equal(waits, [1000])
  let first = attempts[0].get('x-yak-page-request')
  equal(attempts[0].get('x-yak-page-retry'), `${first}:1:0`)
  equal(attempts[1].get('x-yak-page-retry'), `${first}:2:1000`)
  equal(attempts[1].get('x-yak-page-request') != first, true)
})

test('a complete invalid conversation response reports its parse error without retry', async () => {
  let asks = 0
  await assertRejects(
    () =>
      readConversation(at, 'The conversation', active(), {
        fetch: () => {
          asks++
          return Promise.resolve(new Response('not JSON'))
        },
        wait: () => Promise.resolve(),
      }),
    SyntaxError,
  )
  equal(asks, 1)
})
