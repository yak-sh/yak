/// <reference lib="deno.ns" />
// A server told to stop still hears the whole of every request it admitted.
import { equal, test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import type { Listen } from './deno.ts'
import { runs, type Serving } from './tools.ts'

test('a body still arriving at the stop is received before the listener shuts', async () => {
  let stopping = new AbortController()
  let arrived = Promise.withResolvers<void>()
  let shut = Promise.withResolvers<void>()
  let port = 0
  let listen: Listen = (opts, handle) => {
    let server = Deno.serve({
      hostname: opts.hostname,
      port: 0,
      onListen: (addr) => void (port = addr.port),
    }, (request, info) => handle(request, info as never))
    return {
      finished: server.finished,
      shutdown: () => {
        let done = server.shutdown()
        // The stop reaches the runtime a turn later.
        setTimeout(shut.resolve, 5)
        return done
      },
    }
  }
  let host = {
    config: {},
    stopping: stopping.signal,
    duties: () => Promise.resolve(),
    handler: async (request: Request) => {
      arrived.resolve()
      await shut.promise
      return new Response(
        await request.text().catch((error) => `lost: ${error.name}`),
      )
    },
  } as unknown as Serving
  let work = runs(host, {}, listen).serve(
    { entity: { eid: 'serve' } },
    {} as Graph,
  )
  let bytes = new TextEncoder()
  let sent!: ReadableStreamDefaultController<Uint8Array>
  let body = new ReadableStream<Uint8Array>({ start: (c) => void (sent = c) })
  sent.enqueue(bytes.encode('first '))
  let answer = fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body })
  await arrived.promise
  stopping.abort()
  sent.enqueue(bytes.encode('last'))
  sent.close()
  equal(await (await answer).text(), 'first last')
  await work
})
