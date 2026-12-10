import { equal, test } from '@yaks/testing'
import {
  dispatchIn,
  dispatchThrough,
  incoming,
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
