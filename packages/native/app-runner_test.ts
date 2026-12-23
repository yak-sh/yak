import { clock, equal, test, throws } from '@yaks/testing'
import { appRunner, type LocalApps } from './app-runner.ts'
import { type Inbox, type Outbox, said, transfers } from './worker-http.ts'

let invocation = { caller: 'visitor', cpuMs: 50, subRequests: 1 }
let host = (edge: NonNullable<LocalApps<string>['worker']>) => ({
  load: (name: string) => name === 'installed' ? { source: 'entry' } : null,
  outbound: async (request: Request, caller: string) =>
    new Response(`${caller}: ${await request.text()}`),
  worker: edge,
})

let fixture = (receive: (run: Extract<Inbox, { kind: 'run' }>) => void) => {
  let started = Promise.withResolvers<void>()
  let port: MessagePort | undefined
  let stopped = 0
  let worker: NonNullable<LocalApps<string>['worker']> = () => ({
    onerror: null,
    postMessage(message: Inbox) {
      if (message.kind !== 'run') return
      port = message.port
      receive(message)
      started.resolve()
    },
    terminate() {
      stopped++
      port?.close()
    },
  })
  return { worker, started: started.promise, stopped: () => stopped }
}

test('the local runner streams the request through outbound as its caller', async () => {
  let edge = fixture(({ port, request }) => {
    port.onmessage = ({ data }: MessageEvent<Inbox>) => {
      if (data.kind != 'sent') return
      let response = { ...data.response, status: 202 }
      port.postMessage(
        { kind: 'answer', response } satisfies Outbox,
        transfers(response),
      )
    }
    port.postMessage(
      { kind: 'send', id: 0, request } satisfies Outbox,
      transfers(request),
    )
  })
  let reply = await appRunner(host(edge.worker)).script('installed', invocation)
    .fetch(new Request('https://example.invalid'), {
      method: 'POST',
      body: 'changed',
    })
  equal(reply.status, 202)
  equal(await reply.text(), 'visitor: changed')
  equal(edge.stopped(), 1)
})

test('the local runner stops waiting for an app on the host clock', async () => {
  let edge = fixture(() => {})
  let time = clock()
  let app = appRunner({ ...host(edge.worker), time, waitMs: 22 })
  let reply = app.script('installed', invocation).fetch(
    new Request('https://example.invalid'),
  )
  let rejected = throws(() => reply, 'Local app worker timed out')
  await edge.started
  await time.advance(22)
  await rejected
  equal(edge.stopped(), 1)
})

test('the local runner does not start a Worker for an absent release', async () => {
  let app = appRunner(host(() => {
    throw new Error('unexpected Worker')
  }))
  await throws(
    () =>
      app.script('absent', invocation).fetch(
        new Request('https://example.invalid'),
      ),
    'Worker not found: absent',
  )
})

test('the local runner refuses an outbound fetch above the subrequest cap', async () => {
  let edge = fixture(({ port, request }) => {
    port.onmessage = ({ data }: MessageEvent<Inbox>) => {
      if (data.kind != 'refused') return
      let response = said(new Response(data.message))
      port.postMessage(
        { kind: 'answer', response } satisfies Outbox,
        transfers(response),
      )
    }
    port.postMessage({ kind: 'send', id: 0, request } satisfies Outbox)
  })
  let app = appRunner({
    ...host(edge.worker),
    outbound: () => {
      throw new Error('unexpected outbound fetch')
    },
  })
  let reply = await app.script('installed', { ...invocation, subRequests: 0 })
    .fetch(new Request('https://example.invalid'))
  equal(await reply.text(), 'Local app worker exceeded its subrequest limit')
})
