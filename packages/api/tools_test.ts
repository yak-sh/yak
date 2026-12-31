/// <reference lib="deno.ns" />
import { clock, equal, test, tick } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import type { Bundle, Graph } from '@yaks/graph'
import { entering, FINISH, runs, type Serving } from './tools.ts'
import { denoUpgrade, type Incoming, type Listen } from './deno.ts'
import { cutOf, finishes, reads } from './requests.ts'

test('a host that composed no handler has nothing to serve', async () => {
  await assertRejects(
    () =>
      runs({} as Serving).serve(
        { entity: { eid: 'serve' } },
        {} as Graph,
      ) as Promise<
        Bundle[]
      >,
    Error,
    'compose @yaks/api',
  )
})

test('serve authenticates every remote door before its handler runs', async () => {
  let stopping = new AbortController()
  let finished = Promise.withResolvers<void>()
  let bound = Promise.withResolvers<Incoming>()
  let answered = 0
  let host = {
    config: {},
    handler: () => {
      answered++
      return new Response('ok')
    },
    stopping: stopping.signal,
    duties: () => Promise.resolve(),
  } as unknown as Serving
  let listen: Listen = (opts, handle) => {
    equal(opts.hostname, '127.0.0.1')
    bound.resolve(handle)
    return {
      finished: finished.promise,
      shutdown: () => {
        finished.resolve()
        return Promise.resolve()
      },
    }
  }
  let work = runs(host, { token: 'private' }, listen).serve(
    { entity: { eid: 'serve' } },
    {} as Graph,
  )
  try {
    let handle = await bound.promise
    let remote = { remoteAddr: { hostname: '10.10.10.42', port: 1234 } }
    for (
      let path of [
        '/mcp',
        '/who',
        '/query',
        '/apply',
        '/ws',
        '/hooks/notice',
        '/',
      ]
    ) {
      equal(
        (await handle(
          new Request(`http://localhost${path}`, {
            method: 'POST',
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name: 'admin_erase', arguments: {} },
            }),
          }),
          remote,
        )).status,
        401,
      )
    }
    equal(answered, 0)
    equal(
      (await handle(
        new Request('http://localhost/mcp', {
          headers: { authorization: 'Bearer private' },
        }),
        remote,
      )).status,
      200,
    )
    equal(answered, 1)
  } finally {
    stopping.abort()
    await work
  }
})

test('a dedicated listener sets ingress authority even when callers omit or replace it', async () => {
  let stop = new AbortController()
  let handlers = new Map<number, Incoming>()
  let closed: number[] = []
  let listen: Listen = (opts, handle) => {
    handlers.set(opts.port!, handle)
    let done = Promise.withResolvers<void>()
    return {
      finished: done.promise,
      shutdown: () => {
        if (!closed.includes(opts.port!)) closed.push(opts.port!)
        done.resolve()
        return Promise.resolve()
      },
    }
  }
  let host = {
    config: { port: 5173 },
    stopping: stop.signal,
    duties: () => Promise.resolve(),
    handler: (req: Request) =>
      new Response(
        req.headers.get('x-yak-tunnel') == '1' ? 'narrowed' : 'local',
      ),
  } as unknown as Serving
  let work = runs(host, {
    listeners: [{ port: 5174, headers: { 'x-yak-tunnel': '1' } }],
  }, listen).serve({ entity: { eid: 'serve' } }, {} as Graph)
  let peer = { remoteAddr: { hostname: '127.0.0.1', port: 1 } }
  try {
    for (let mark of [undefined, '0', '']) {
      let req = new Request('http://box/apply', {
        headers: mark == null ? {} : { 'x-yak-tunnel': mark },
      })
      equal(await (await handlers.get(5174)!(req, peer)).text(), 'narrowed')
    }
    equal(
      await (await handlers.get(5173)!(new Request('http://box/apply'), peer))
        .text(),
      'local',
    )
  } finally {
    stop.abort()
    await work
  }
  equal(closed.sort(), [5173, 5174])
})

test('an idle listener closing leaves another listener time to finish its reply', async () => {
  let stopping = new AbortController()
  let handlers = new Map<number, Incoming>()
  let drained = Promise.withResolvers<void>()
  let reply = Promise.withResolvers<void>()
  let listen: Listen = ({ port = 0 }, handle) => {
    handlers.set(port, handle)
    let finished = Promise.withResolvers<void>()
    return {
      finished: finished.promise,
      shutdown: async () => {
        if (port == 5174) await drained.promise
        finished.resolve()
      },
    }
  }
  let cancelled = false
  let host = {
    config: { port: 5173 },
    stopping: stopping.signal,
    duties: () => Promise.resolve(),
    handler: () =>
      new Response(
        new ReadableStream({
          async start(output) {
            await reply.promise
            if (cancelled) return
            output.enqueue(new TextEncoder().encode('final reply'))
            output.close()
          },
          cancel: () => void (cancelled = true),
        }),
      ),
  } as unknown as Serving
  let work = runs(host, { listeners: [{ port: 5174 }] }, listen).serve(
    { entity: { eid: 'serve' } },
    {} as Graph,
  )
  try {
    let answer = await handlers.get(5174)!(
      new Request('http://box/operator/turn', { method: 'POST' }),
      { remoteAddr: { hostname: '127.0.0.1', port: 1 } },
    )
    let body = answer.text()
    stopping.abort()
    await tick()
    reply.resolve()
    equal(await body, 'final reply')
  } finally {
    stopping.abort()
    reply.resolve()
    drained.resolve()
    await work
  }
})

// A host's reporter knows its own reason for stopping and files nothing for it,
// so a cut read has to reject with that reason wherever it is caught.
test("a call cut at the end of the grace is given the host's reason for stopping", async () => {
  let stopping = new AbortController()
  let finished = Promise.withResolvers<void>()
  let bound = Promise.withResolvers<Incoming>()
  let cut: AbortSignal | undefined
  let host = {
    config: {},
    stopping: stopping.signal,
    duties: () => Promise.resolve(),
    handler: (request: Request) => {
      reads(request)
      cut = cutOf(request)
      return new Promise<Response>(() => {})
    },
  } as unknown as Serving
  let listen: Listen = (_opts, handle) => {
    bound.resolve(handle)
    return {
      finished: finished.promise,
      shutdown: () => Promise.resolve(finished.resolve()),
    }
  }
  let work = runs(host, {}, listen).serve(
    { entity: { eid: 'serve' }, call: { to: 'serve', args: { grace: 0 } } },
    {} as Graph,
  )
  let answer = (await bound.promise)(
    new Request('http://box/mcp', { method: 'POST' }),
    { remoteAddr: { hostname: '127.0.0.1', port: 1 } },
  )
  await tick()
  stopping.abort()
  equal((await answer).status, 503)
  await work
  equal(cut?.reason === stopping.signal.reason, true)
})

// Two replies that finish: one ends on its own after the grace, the other never
// does, and the server stops without it once its time is up.
test('a stopping server lets a reply that finishes go on, for a bounded time', async () => {
  let time = clock()
  let stopping = new AbortController()
  let finished = Promise.withResolvers<void>()
  let bound = Promise.withResolvers<Incoming>()
  let outs: ReadableStreamDefaultController<Uint8Array>[] = []
  let host = {
    config: {},
    stopping: stopping.signal,
    duties: () => Promise.resolve(),
    handler: (request: Request) => {
      finishes(request)
      return new Response(
        new ReadableStream({ start: (out) => void outs.push(out) }),
      )
    },
  } as unknown as Serving
  let bodies: Promise<string>[] = []
  let listen: Listen = (_opts, handle) => {
    bound.resolve(handle)
    return {
      finished: finished.promise,
      // As a listener does, it ends once every reply it is sending has.
      shutdown: () => Promise.all(bodies).then(() => finished.resolve()),
    }
  }
  let stopped = false
  let work = Promise.resolve(
    runs(host, {}, listen, time).serve(
      { entity: { eid: 'serve' }, call: { to: 'serve', args: { grace: 0 } } },
      {} as Graph,
    ),
  ).then(() => stopped = true)
  let handle = await bound.promise
  for (let path of ['ends', 'hangs']) {
    let answer = await handle(
      new Request(`http://box/${path}`, { method: 'POST' }),
      { remoteAddr: { hostname: '127.0.0.1', port: 1 } },
    )
    bodies.push(answer.text())
  }
  stopping.abort()
  await tick()
  outs[0].enqueue(new TextEncoder().encode('the rest'))
  outs[0].close()
  equal(await bodies[0], 'the rest')
  await time.advance(FINISH - 1)
  equal(stopped, false)
  await time.advance(1)
  await work
  equal(await bodies[1], '')
})

test("a listener's marked request still upgrades to a socket that answers", async () => {
  let server = Deno.serve(
    { port: 0, hostname: '127.0.0.1', onListen: () => {} },
    entering((request) => {
      let mark = request.headers.get('x-yak-tunnel')
      let { socket, response } = denoUpgrade(request)
      socket.addEventListener(
        'message',
        (e) => socket.send(`${e.data} ${mark}`),
      )
      return response
    }, { 'x-yak-tunnel': '1' }),
  )
  let ws = new WebSocket(`ws://127.0.0.1:${server.addr.port}/ws`)
  try {
    let heard = await new Promise((resolve, reject) => {
      ws.onopen = () => ws.send('clock')
      ws.onmessage = (e) => resolve(e.data)
      ws.onerror = (e) => reject(new Error((e as ErrorEvent).message))
    })
    equal(heard, 'clock 1')
  } finally {
    ws.close()
    await server.shutdown()
  }
})

test('serve on a socket opens no port and answers at the address asked for', async () => {
  let stopping = new AbortController()
  let bound: Parameters<Listen>[0][] = []
  let handle: Incoming | undefined
  let listen: Listen = (opts, incoming) => {
    bound.push(opts)
    handle = incoming
    let done = Promise.withResolvers<void>()
    return {
      finished: done.promise,
      shutdown: () => Promise.resolve(done.resolve()),
    }
  }
  let host = {
    config: { port: 5173 },
    stopping: stopping.signal,
    duties: () => Promise.resolve(),
    handler: (r: Request) => new Response(r.url),
  } as unknown as Serving
  let work = runs(host, { listeners: [{ port: 5174 }] }, listen).serve(
    {
      entity: { eid: 'serve' },
      call: { to: 'serve', args: { socket: '/run/a.sock' } },
    },
    {} as Graph,
  )
  try {
    await tick()
    equal(bound.map((o) => [o.path, o.port]), [['/run/a.sock', undefined]])
    let ask = async (headers: Record<string, string>) => {
      let request = new Request('http://ada.test/x?q=1', { headers })
      // Deno names a socket's requests by a scheme no Request can be made with.
      Object.defineProperty(request, 'url', {
        value: 'http+unix://ada.test/x?q=1',
      })
      let answer = await handle!(request, { remoteAddr: { transport: 'unix' } })
      return await answer.text()
    }
    equal(await ask({}), 'http://ada.test/x?q=1')
    equal(
      await ask({ 'x-forwarded-proto': 'https' }),
      'https://ada.test/x?q=1',
    )
  } finally {
    stopping.abort()
    await work
  }
})
