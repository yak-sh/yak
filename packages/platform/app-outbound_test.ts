import { clock, equal, test } from '@yaks/testing'
import {
  caughtUp,
  dispatchIn,
  dispatchThrough,
  incoming,
  lagging,
  outgoing,
} from './app-outbound.ts'

test('the outbound service forwards every call and its trusted caller through fetch', async () => {
  let trusted = { app: 'room' }
  for (let upgrade of ['websocket', null]) {
    let response = new Response()
    let request = new Request('https://game.test/api/ws', {
      headers: {
        ...(upgrade ? { upgrade } : {}),
        'x-yak-outbound-caller': '{"app":"another"}',
      },
    })
    let result = await outgoing(request, trusted, {
      fetch: (req) =>
        incoming(req, (request, caller) => {
          equal(caller, trusted)
          equal(request.headers.get('upgrade'), upgrade)
          equal(request.headers.has('x-yak-outbound-caller'), false)
          return Promise.resolve(response)
        }),
    })
    equal(result === response, true)
  }
})

test('the outbound entrypoint serves any call that names its caller, and refuses one that does not', async () => {
  let served = (req: Request) =>
    incoming(
      req,
      async (request, caller) =>
        Response.json({ caller, body: await request.text() }),
    )
  let call = new Request('https://room.test/api/pdf', {
    method: 'POST',
    body: 'pdf',
    headers: { 'x-yak-outbound-caller': '{"app":"room"}' },
  })
  equal(await (await served(call)).json(), {
    caller: { app: 'room' },
    body: 'pdf',
  })
  equal((await served(new Request('https://room.test/api/pdf'))).status, 400)
})

test('a split object dispatches with the app caller, limits and stream intact', async () => {
  let caller = { app: 'room', level: 'editor' }
  let options = {
    outbound: { CALLER: caller },
    limits: { cpuMs: 15, subRequests: 4 },
  }
  let answer = new Response('stream')
  let relay = dispatchThrough<typeof caller>({
    fetch: (request) =>
      dispatchIn({
        get: (name, args, got) => {
          equal([name, args, got], ['room_app', {}, options])
          return {
            fetch: async (req) => {
              equal(req.headers.has('x-yak-dispatch'), false)
              equal(await req.text(), 'request body')
              return answer
            },
          }
        },
      }, request),
  })
  let request = new Request('https://room.test/api', {
    method: 'POST',
    body: 'request body',
    headers: { 'x-yak-dispatch': 'untrusted' },
  })
  equal(await relay.get('room_app', {}, options).fetch(request), answer)
})

let older = { id: 'a', at: '2026-12-22T23:00:00Z', worker: 'yak' }
let later = { id: 'b', at: '2026-12-22T23:20:00Z', worker: 'yak' }

test('only a refusal by an older deploy of the same Worker is marked as behind', () => {
  let marked = (status: number, ran = later, mine = older) =>
    lagging(new Response('no', { status }), ran, mine).headers.has(
      'x-yak-behind',
    )
  equal([400, 401, 403, 404].map((s) => marked(s)), [true, true, true, true])
  equal([200, 302, 429, 500].map((s) => marked(s)), [
    false,
    false,
    false,
    false,
  ])
  equal(marked(404, older, later), false)
  equal(marked(404, later, later), false)
  equal(marked(404, { ...later, worker: 'yak-site' }), false)
})

test('an app read an older deploy refused is sent again until the newer one answers', async () => {
  let asked = async (method: string, behind: number, until?: number) => {
    let time = clock(0)
    let sends = 0
    let send = () =>
      Promise.resolve(
        ++sends > behind
          ? new Response('rows')
          : lagging(new Response('no', { status: 404 }), later, older),
      )
    let req = new Request('https://room.test/api/query', { method })
    let done = false
    let answer = caughtUp(send, req, until, time).finally(() => done = true)
    while (!done) await time.advance(1_000)
    let res = await answer
    equal(res.headers.has('x-yak-behind'), false)
    return [sends, res.status, await res.text()]
  }
  equal(await asked('GET', 2, 60_000), [3, 200, 'rows'])
  // The page's wait, a write and a call with no deadline each end the resends.
  equal(await asked('GET', 9, 400), [2, 404, 'no'])
  equal(await asked('POST', 1, 60_000), [1, 404, 'no'])
  equal(await asked('GET', 1), [1, 404, 'no'])
})
