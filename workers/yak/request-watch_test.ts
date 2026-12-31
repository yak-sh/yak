import { clock, equal, ok, test, throws } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { apart, elapsed, tallying } from '@yaks/workerd/hops'
import { entry } from './defects-runtime.ts'
import { TIME_LEFT } from '@yaks/workerd/fetch'
import { doing, timeouts } from '@yaks/workerd/waits'

let fixture = () => {
  let rows: Bundle[][] = [], time = clock()
  let env = {
    CLOCK: time,
    ERRORS: {
      send: (batch: Bundle[]) => {
        rows.push(batch)
        return Promise.resolve()
      },
    },
    CF_VERSION_METADATA: { id: 'deploy' },
  }
  let run = (
    path: string,
    work: () => Promise<Response>,
    headers?: HeadersInit,
  ) => entry(env, 'gateway fetch', work, new Request(path, { headers }))
  return { rows, time, run }
}

test('an unanswered connector request returns a timeout and reports its pending waits', async () => {
  let f = fixture(), vault = Promise.withResolvers<Response>()
  let result = f.run('https://yaks.app/mcp?token=secret', async () => {
    await elapsed('directory_wait', () => Promise.resolve())
    return tallying(new Map(), () => elapsed('vault_wait', () => vault.promise))
  })
  await f.time.advance(49_999)
  equal(f.rows, [])
  await f.time.advance(1)
  let answer = await result
  equal(answer.status, 504)
  equal(answer.headers.get('cache-control'), 'no-store')
  equal((await answer.json()).error.code, 'timeout')
  equal(f.rows.length, 1)
  let [error, http] = f.rows[0]
  equal(
    (error.error as { tags: Record<string, string> }).tags.waiting,
    '[{"name":"vault_wait","ms":50000}]',
  )
  equal((http.request as { url: string }).url, 'https://yaks.app/mcp')
  equal(error.during, { request: http.entity.eid })
  vault.resolve(new Response('late'))
  await f.time.advance(120_000)
  equal(f.rows.length, 1)
  equal(f.time.pending(), 0)
})

test('a timed-out request names the work it asked for, and is filed as before', async () => {
  let f = fixture(), stuck = Promise.withResolvers<Response>()
  let result = f.run('https://yaks.app/mcp', () => {
    doing('app_install')
    return stuck.promise
  })
  await f.time.advance(50_000)
  equal((await result).status, 504)
  let { fault, tags } = f.rows[0][0].error as {
    fault: string
    tags: Record<string, string>
  }
  equal([fault, tags.doing, tags.waiting], [
    'request timeout',
    'app_install',
    'handler',
  ])
  stuck.resolve(new Response('late'))
})

test('a request standing only on a stalled store files under the store timeout', async () => {
  let f = fixture(), store = Promise.withResolvers<Response>()
  let result = f.run(
    'https://ashcombe.yaks.app/ancestry/api/ws',
    () => elapsed('store_wait', () => store.promise, 'ashcombe/ancestry /ws'),
  )
  await f.time.advance(50_000)
  equal((await result).status, 504)
  let { fault, tags } = f.rows[0][0].error as {
    fault: string
    tags: Record<string, string>
  }
  equal([fault, tags.store], ['store graph timeout', 'ashcombe/ancestry'])
  store.resolve(new Response('late'))
})

test('a request that spent its time elsewhere and asked a store late is not filed under the store', async () => {
  let f = fixture(), store = Promise.withResolvers<Response>()
  let result = f.run(
    'https://yourname.yaks.app/recipes/api/query',
    async () => {
      await elapsed(
        'directory_retry_wait',
        () => new Promise<void>((done) => f.time.after(49_000, done)),
      )
      return elapsed(
        'store_wait',
        () => store.promise,
        'yourname/recipes /query',
      )
    },
  )
  await f.time.advance(50_000)
  equal((await result).status, 504)
  let { fault, tags } = f.rows[0][0].error as {
    fault: string
    tags: Record<string, string>
  }
  equal([fault, tags.store], ['request timeout', undefined])
  store.resolve(new Response('late'))
})

test('a request answers a moment before its caller stops waiting', async () => {
  let f = fixture(), vault = Promise.withResolvers<Response>()
  let result = f.run(
    'https://crayonbloom.com/_web/install/apple-touch-icon.png',
    () => elapsed('vault_wait', () => vault.promise),
    { [TIME_LEFT]: '40000' },
  )
  await f.time.advance(38_999)
  equal(f.rows, [])
  await f.time.advance(1)
  equal((await result).status, 504)
  equal(
    (f.rows[0][0].error as { tags: Record<string, string> }).tags.waiting,
    '[{"name":"vault_wait","ms":39000}]',
  )
  vault.resolve(new Response('late'))
})

test('a stalled push includes its timing in the 504 and the tracker report', async () => {
  let f = fixture(), draft = Promise.withResolvers<Response>()
  let timing = 'import;dur=1438, tree;dur=120'
  let result = f.run('https://yaks.app/.git/git-receive-pack', () => {
    timeouts(() => timing)
    return draft.promise
  })
  await f.time.advance(50_000)
  let answer = await result
  equal(answer.status, 504)
  equal(answer.headers.get('server-timing'), timing)
  let [issue] = f.rows[0]
  equal(
    (issue.error as { tags: Record<string, string> }).tags.server_timing,
    timing,
  )
  draft.resolve(new Response('late'))
})

test('interleaved requests keep their waits apart and ignore detached work', async () => {
  let f = fixture(),
    first = Promise.withResolvers<Response>(),
    second = Promise.withResolvers<Response>(),
    detached = Promise.withResolvers<void>()
  let a = f.run(
    'https://yaks.app/first',
    () => elapsed('vault_wait', () => first.promise),
  )
  let b = f.run('https://yaks.app/second', () => {
    void apart(() => elapsed('detached_wait', () => detached.promise))
    return elapsed('directory_wait', () => second.promise)
  })
  first.resolve(new Response('first'))
  equal(await (await a).text(), 'first')
  await f.time.advance(50_000)
  equal((await b).status, 504)
  equal(f.rows.length, 1)
  equal(
    (f.rows[0][1].request as { url: string }).url,
    'https://yaks.app/second',
  )
  equal(
    (f.rows[0][0].error as { tags: Record<string, string> }).tags.waiting,
    '[{"name":"directory_wait","ms":50000}]',
  )
  second.resolve(new Response('late'))
  detached.resolve()
})

test('completed and failed handlers cancel the deadline and a stream keeps its lifetime', async () => {
  let f = fixture()
  let at = 'https://yaks.app/feed'
  await throws(() =>
    f.run(at, () => {
      throw Error('synchronous')
    }), 'synchronous')
  await throws(
    () => f.run(at, () => Promise.reject(Error('asynchronous'))),
    'asynchronous',
  )
  let body = new ReadableStream<Uint8Array>()
  let response = new Response(body, {
    headers: { 'content-type': 'text/event-stream' },
  })
  equal(await f.run(at, () => Promise.resolve(response)), response)
  equal(f.time.pending(), 0)
  await f.time.advance(120_000)
  equal(f.rows.length, 2)
  ok(!body.locked)
  await body.cancel()
})

test('a request standing only on a stalled directory files under the directory stall', async () => {
  let f = fixture(), directory = Promise.withResolvers<Response>()
  let result = f.run(
    'https://crayonbloom.com/',
    () =>
      elapsed(
        'directory_batch_send_wait',
        () =>
          elapsed(
            'directory_wait',
            () => directory.promise,
            'yak/platform /query',
          ),
      ),
  )
  await f.time.advance(50_000)
  equal((await result).status, 504)
  equal((f.rows[0][0].error as { fault: string }).fault, 'directory stall')
  directory.resolve(new Response('late'))
})

test('a request sent with a second left runs in the time it has', async () => {
  let f = fixture()
  let result = f.run(
    'https://checks.yaks.fyi/api/apply',
    () => Promise.resolve(new Response('applied')),
    { [TIME_LEFT]: '1000' },
  )
  let answer = await result
  equal([answer.status, await answer.text()], [200, 'applied'])
  equal(f.rows, [])
})

test('a request sent with no time left is answered without running', async () => {
  let f = fixture(), ran = false
  let answer = await f.run(
    'https://checks.yaks.fyi/api/apply',
    () => {
      ran = true
      return Promise.resolve(new Response('applied'))
    },
    { [TIME_LEFT]: '0' },
  )
  equal([answer.status, ran], [504, false])
  equal(
    (f.rows[0][0].error as { tags: Record<string, string> }).tags.left_ms,
    '0',
  )
})
