import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { Refusal, store, was } from './mod.ts'
import { allowed, principal, who } from './caller.ts'

let answering = (answer: () => Response) =>
  store({ fetch: () => Promise.resolve(answer()) })

let calls = [
  ['read', (s) => s.query('.book')],
  ['write', (s) => s.apply([])],
  ['guarded write', (s) => s.guarded([])],
] satisfies [string, (s: ReturnType<typeof store>) => Promise<unknown>][]

for (let [name, run] of calls) {
  test(`a failed Store ${name} keeps its diagnostics out of its message`, async () => {
    for (let requestId of ['first', 'second']) {
      let body = `upstream failure for ${requestId}`
      let error = await assertRejects(
        () =>
          run(answering(() =>
            new Response(body, {
              status: 500,
              headers: { 'x-request-id': requestId },
            })
          )),
        Error,
        `Store ${name} failed (500)`,
      )
      assertEquals(error.cause, { status: 500, requestId, body })
      assertEquals(error instanceof Refusal, false)
    }
  })

  test(`a refused Store ${name} is the caller's no, at its status`, async () => {
    let error = await assertRejects(
      () => run(answering(() => new Response('not yours', { status: 403 }))),
      Refusal,
      'not yours',
    )
    assertEquals(error.status, 403)
  })
}

test('a guarded write another write beat answers false', async () => {
  for (let error of ['Stale', { name: 'Stale' }]) {
    let s = answering(() => Response.json({ error }, { status: 409 }))
    assertEquals(await s.guarded([]), false)
  }
  assertEquals(await answering(() => Response.json({})).guarded([]), true)
})

test('a write answered without a body applied nothing to report', async () => {
  let s = answering(() => new Response(null, { status: 204 }))
  assertEquals(await s.apply([]), { bundles: [] })
})

test('reads and writes reach the Store doors', async () => {
  let sent: string[] = []
  let s = store({
    fetch: (path, init) => {
      sent.push(`${init?.method ?? 'GET'} ${path} ${init?.body ?? ''}`)
      return Promise.resolve(Response.json(
        path.startsWith('/query') ? [] : {
          bundles: [],
        },
      ))
    },
  })
  await s.query('.book&.limit=1')
  await s.apply([{ book: {} }])
  assertEquals(sent, [
    'GET /query?q=.book%26.limit%3D1 ',
    'POST /apply {"entities":[{"book":{}}]}',
  ])
})

test('was guards only the components a row has', () => {
  let guard = was({ book: { title: 'A' } }, ['book', 'page'])
  assertEquals(Object.keys(guard), ['book'])
  assertEquals(typeof guard.book.title, 'string')
})

let vouched = (headers: Record<string, string>) =>
  who(new Request('https://app.test/', { headers }))
let browser = '0190e0c4-4a52-7b0e-9a3c-1f2d3e4f5a6b'

test('a person keeps what their signed-in browsers started', () => {
  let person = vouched({
    'x-yak-person': 'ana',
    'x-yak-browsers': `${browser}, not-an-id`,
  })
  assertEquals(person.browsers, [browser])
  assertEquals(
    vouched({ 'x-yak-via': browser, 'x-yak-browsers': browser }).browsers,
    undefined,
  )
  assertEquals(allowed({ via: browser }, person), true)
  assertEquals(allowed({ owner: 'bo', via: browser }, person), false)
  let visitor = vouched({ 'x-yak-via': browser })
  assertEquals(allowed({ via: browser }, visitor), true)
  assertEquals(principal(visitor), { via: browser })
})

test('a caller with no vouch cannot keep a row', () => {
  let error = (() => {
    try {
      principal(vouched({}))
    } catch (e) {
      return e as Refusal
    }
  })()
  assertEquals(error?.status, 401)
})
