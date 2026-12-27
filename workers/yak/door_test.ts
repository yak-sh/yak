// The kernel's door to a store: where its object stands, what it says on
// every request, and what it counts. Its resends are @yaks/durable-object's
// (packages/durable-object/door_test.ts).
import { PLATFORM_OBJECT, STORES_AT } from '@yaks/platform/hosted-children'
import { clock, test } from '@yaks/testing'
import { IDEMPOTENCY } from '@yaks/durable-object/door'
import { assertEquals, assertRejects } from '@std/assert'
import { stub } from '@std/testing/mock'
import { ACCEPTED, doorOf } from '@yaks/store/door'
import { storeOf as door } from './speaks.ts'
import {
  type Answer,
  namespace,
} from '../../packages/durable-object/testing.ts'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { retry as retryWrite } from '@yaks/store/write-log'
import { counts, tallying } from '@yaks/workerd/hops'
import { directory } from './directory.ts'
import { EPOCH } from '@yaks/directory/directory-copy'
import { caught, within } from '@yaks/workerd/defects'
import { FILED } from '@yaks/api/refuse'
import { STALLED } from '@yaks/durable-object/resets'
import { STORE_STALL } from '@yaks/store/door'
import type { Bundle, Comp } from '@yaks/graph'

// Every store door here sends again without pausing.
let storeOf = (answers: Answer[], name = 'jeff') => {
  let ns = namespace(answers)
  return { ns, store: door(ns, name, undefined, () => Promise.resolve()) }
}

// A caller that throws its own error on a store's 504 and catches it, as the
// People page reads each app's role definitions (directory.ts `appRoleRows`).
let rethrown = async (filed: boolean) => {
  let reports: Bundle[] = []
  let time = clock()
  let env = {
    ERRORS: {
      send: (rows: Bundle[]) => (reports.push(...rows), Promise.resolve()),
    },
  }
  let { store } = storeOf([
    new Response('{}', { status: 504, headers: filed ? { [FILED]: '1' } : {} }),
  ])
  await within(env, {}, async () => {
    try {
      await store.consume('/query', (r) => {
        throw new Error(`Role definitions: ${r.status}`)
      })
    } catch (error) {
      caught(error, { request: 'People role definitions' })
    }
  }, time)
  await time.advance(10_000)
  return reports.filter((row) => row.exception).length
}

test('an error thrown on an answer the store filed is not filed again', async () => {
  assertEquals([await rethrown(true), await rethrown(false)], [0, 1])
})

test('a store that restarted on a stall is filed under the stall, and asked again', async () => {
  let reports: Bundle[] = []
  let env = {
    ERRORS: {
      send: (rows: Bundle[]) => (reports.push(...rows), Promise.resolve()),
    },
  }
  let { store } = storeOf([new Error(STALLED), 'ok'], 'ada/cookbook')
  let answer = await within(env, {}, () => store('/query'), clock())
  assertEquals(await answer.text(), 'ok')
  assertEquals(
    reports.filter((row) => row.error).map((row) => {
      let { fault, tags } = row.error as { fault: string; tags: Comp }
      return [fault, tags.store]
    }),
    [[STORE_STALL, 'ada/cookbook']],
  )
})

test('a request sums statement counts from each store response', async () => {
  let tally = new Map<string, number>()
  let next = 0
  await tallying(tally, async () => {
    let door = doorOf(() =>
      Promise.resolve(
        new Response('', {
          headers: {
            'x-yak-stmts': String(++next * 2),
            'x-yak-hops': '1',
          },
        }),
      ), 'jeff')
    await Promise.all([door('/query'), door('/query')])
  })
  assertEquals(tally.get('stmts'), 6)
  assertEquals(counts(tally).hops, 4)
})

test('every object is created beside the kernel, on a fresh stub per send', async () => {
  let gone = new Error('Durable Object reset because its code was updated.')
  let app = storeOf([gone, 'ok'], 'ada/cookbook.1f7c3e')
  assertEquals(await (await app.store('/query')).text(), 'ok')
  let directory = storeOf([], PLATFORM_STORE)
  await directory.store('/query')
  let hint = { locationHint: STORES_AT }
  assertEquals([...app.ns.gets, ...directory.ns.gets], [
    ['ada/cookbook.1f7c3e', hint],
    ['ada/cookbook.1f7c3e', hint],
    [PLATFORM_OBJECT, hint],
  ])
})

test('a directory revision read receives its whole answer across a deploy reset', async () => {
  let broken = new Response(
    new ReadableStream({
      start(out) {
        out.error(Object.assign(
          new Error(
            'Durable Object reset because a newer deploy reached it: b',
          ),
          { durableObjectReset: true, remote: true },
        ))
      },
    }),
    { headers: { [EPOCH]: '1' } },
  )
  let { ns, store } = storeOf([
    broken,
    Response.json([], { headers: { [EPOCH]: '1' } }),
  ], PLATFORM_STORE)
  let dir = directory({
    fetch: (req) => {
      let url = new URL(req.url)
      return store(url.pathname + url.search, req)
    },
  })
  assertEquals(await dir.space('missing'), null)
  assertEquals(ns.gets.length, 2)
})

test('a queued graph read gives up while an unconfirmed write keeps its receipt', async () => {
  let time = clock()
  let arrived: Request[] = []
  let late = Promise.withResolvers<Response>()
  let store = door(
    {
      idFromName: (name) => name,
      get: () => ({
        fetch: (req) => {
          arrived.push(req)
          return late.promise.then((r) => r.clone())
        },
      }),
    },
    'ada/cookbook',
    { eid: 'app', access: 'private' },
    undefined,
    undefined,
    time,
  )
  let read = store('/query?q=.doc')
  let write = store('/apply', { method: 'POST', body: '[]' })
  await time.advance(10_000)
  assertEquals((await read).status, 504)
  await time.advance(20_000)
  let unconfirmed = await write
  assertEquals(unconfirmed.status, 504)
  assertEquals(
    (await unconfirmed.json()).message,
    'The Store has not confirmed the write. Check its state before trying again.',
  )
  assertEquals(arrived.map((req) => req.signal.aborted), [true, false])
  assertEquals(arrived[1].headers.has(IDEMPOTENCY), true)
  assertEquals(await arrived[1].text(), '[]')
  late.resolve(Response.json([]))
  assertEquals(arrived.length, 2)
})

for (
  let [what, path, init, app] of [
    ['a command', '/restart', { method: 'POST' }, true],
    ["the platform's own write", '/apply', { method: 'POST' }, false],
    ['a wake', '/wake', {}, true],
    ['an upgrade', '/ws', { headers: { upgrade: 'websocket' } }, true],
  ] as const
) {
  test(`${what} no Store answers is answered 504 after a minute, and never cancelled`, async () => {
    let time = clock(), arrived: Request[] = []
    let store = door(
      {
        idFromName: (name) => name,
        get: () => ({
          fetch: (req) => {
            arrived.push(req)
            return new Promise<Response>(() => {})
          },
        }),
      },
      'ada/cookbook',
      app ? { eid: 'app', access: 'private' } : undefined,
      undefined,
      undefined,
      time,
    )
    let status: number | undefined
    let asked = store(path, init).then(async (answer) => {
      status = answer.status
      return (await answer.json()).message.includes('not confirmed the write')
    })
    await time.advance(59_000)
    assertEquals(status, undefined)
    await time.advance(1_000)
    assertEquals([await asked, status], ['method' in init, 504])
    assertEquals(arrived.map((req) => req.signal.aborted), [false])
  })
}

test('a write its Store commits after a restart answers with its receipt', async () => {
  let time = clock()
  let late = Promise.withResolvers<Response>()
  let store = door(
    {
      idFromName: (name) => name,
      get: () => ({ fetch: () => late.promise }),
    },
    'ada/cookbook',
    { eid: 'app', access: 'private' },
    undefined,
    undefined,
    time,
  )
  let write = store('/apply', { method: 'POST', body: '[]' })
  await time.advance(15_000)
  late.resolve(Response.json({ ok: true, aliases: {}, bundles: [] }))
  let answer = await write
  assertEquals(answer.status, 200)
  assertEquals((await answer.json()).ok, true)
})

for (let headers of [false, true]) {
  test(`a Store timeout can be traced ${headers ? 'after' : 'before'} response headers`, async () => {
    using logged = stub(console, 'error')
    let time = clock(), rows: Bundle[] = []
    let reply = Promise.withResolvers<Response>()
    let store = door(
      {
        idFromName: (name) => name,
        get: () => ({ fetch: () => reply.promise }),
      },
      'ada/cookbook',
      { eid: 'app', access: 'private' },
      undefined,
      undefined,
      time,
    )
    let env = {
      ERRORS: {
        send: (batch: Bundle[]) => Promise.resolve(void rows.push(...batch)),
      },
    }
    let body: ReadableStreamDefaultController<Uint8Array> | undefined
    let result = await within(env, {}, async () => {
      let requested = store('/query?q=private')
      if (headers) {
        // An old Store's 503 body is read to find out whether to resend.
        await time.advance(200)
        reply.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start: (out) => {
                body = out
              },
            }),
            { status: 503 },
          ),
        )
      }
      await time.advance(headers ? 9_800 : 10_000)
      return await requested
    }, time)
    assertEquals([result.status, result.headers.get(FILED)], [504, '1'])
    assertEquals(rows.length, 1)
    assertEquals(logged.calls.map(({ args }) => args), [[{
      message: 'store graph timeout',
      occurrence: rows[0].entity.eid,
      admission: 'anonymous',
      elapsed_ms: '10000',
      headers_ms: headers ? '200' : undefined,
    }]])
    assertEquals(
      ((rows[0].error as Comp).tags as Record<string, string>).headers_ms,
      headers ? '200' : undefined,
    )
    if (body) body.close()
    else reply.resolve(Response.json([]))
  })
}

test('an interrupted recovery command is not silently sent again', async () => {
  let { ns, store } = storeOf([
    new Error(
      'Durable Object storage operation exceeded timeout which caused object to be reset.',
    ),
    Response.json({ writes: [] }),
  ])
  await assertRejects(
    () => retryWrite(store, 1),
    Error,
    'storage operation exceeded timeout',
  )
  assertEquals(ns.sent.length, 1)
})

test('the store door strips a visitor administrative claim and carries only its own vouch', async () => {
  for (
    let header of [
      'x-yak-administrative',
      'x-yak-actor',
      'x-yak-observe',
      ACCEPTED,
    ]
  ) {
    let seen: (string | null)[] = []
    let door = doorOf((req) => {
      seen.push(req.headers.get(header))
      return Promise.resolve(new Response(''))
    }, 'shop')
    let request = () =>
      new Request('https://shop/ws', { headers: { [header]: '1' } })
    await door('/query', request())
    await door('/query', request(), { [header]: '1' })
    assertEquals(seen, [null, '1'])
  }
})

test('Store policy is carried only from Served, never visitor headers', async () => {
  let seen: (string | null)[] = []
  let send = (req: Request) => {
    seen.push(req.headers.get('x-yak-policy'))
    return Promise.resolve(new Response(''))
  }
  let incoming = () =>
    new Request('http://visitor', { headers: { 'x-yak-policy': '999' } })
  await doorOf(send, 'app')('/query', incoming())
  await doorOf(send, 'app', { eid: 'app', access: 'private', policy: 12 })(
    '/query',
    incoming(),
  )
  assertEquals(seen, [null, '12'])
})

// A store that answers its first read and then stops running, as Cloudflare
// stops an object now and then; and the warnings and bugs its readers file.
let pausing = async (headers: Record<string, string>) => {
  let time = clock(), rows: Bundle[] = [], held: Promise<void>[] = []
  let shelf = new Map<string, Response>()
  let running = true
  let ns = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: (req: Request) =>
        running ? Promise.resolve(Response.json([{ title: 'Soup' }])) : (
          new Promise<Response>((_, fail) =>
            req.signal.addEventListener('abort', () => fail(req.signal.reason))
          )
        ),
    }),
  }
  let kept = () =>
    Promise.resolve({
      match: (req: Request) => Promise.resolve(shelf.get(req.url)?.clone()),
      put: (req: Request, res: Response) =>
        Promise.resolve(void shelf.set(req.url, res)),
    })
  let store = door(
    ns,
    `ada/cookbook.${crypto.randomUUID().slice(0, 6)}`,
    { eid: 'app', access: 'public', release: '3' },
    undefined,
    undefined,
    time,
    kept,
  )
  let env = {
    ERRORS: {
      send: (batch: Bundle[]) => Promise.resolve(void rows.push(...batch)),
    },
  }
  let read = () => store('/query?q=.recipe', {}, headers)
  await within(env, {}, read, time, { retain: (work) => held.push(work) })
  // Its answer is kept behind it.
  await Promise.all(held)
  running = false
  let answer = await within(env, {}, async () => {
    let reading = read()
    await time.advance(5_000)
    await time.advance(5_000)
    return await reading
  }, time)
  return {
    status: answer.status,
    body: answer.ok ? await answer.json() : undefined,
    reports: rows.flatMap((row) => {
      if (!row.error) return []
      let { level, tags } = row.error as Comp
      return [[level, (tags as Comp).admission]]
    }),
  }
}

test('a paused store answers a read anybody may make from its kept answer, with a warning', async () => {
  assertEquals(await pausing({}), {
    status: 200,
    body: [{ title: 'Soup' }],
    reports: [['warning', 'anonymous']],
  })
})

test("a paused store's signed-in read still waits out its deadline", async () => {
  let { status, reports } = await pausing({ 'x-yak-person': 'ada' })
  assertEquals([status, reports], [504, [['error', 'signed-in']]])
})

test("a signed-out visitor's read through its browser is answered from the kept answer", async () => {
  assertEquals(
    await pausing({
      'x-yak-via': 'ada-browser',
      'x-yak-visit': '1',
      'x-yak-role': 'viewer',
    }),
    {
      status: 200,
      body: [{ title: 'Soup' }],
      reports: [['warning', 'scoped']],
    },
  )
})
