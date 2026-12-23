import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import { jsonFrames } from './sse.ts'

let fault = (kind: string, message: string) => new Error(`${kind}: ${message}`)

test("a reader's own stop or deadline is not a dropped connection", async () => {
  let read = async (error: unknown) => {
    let body = new ReadableStream<Uint8Array>({ start: (c) => c.error(error) })
    for await (let _ of jsonFrames(body, fault));
  }
  for (let name of ['AbortError', 'TimeoutError']) {
    let error = await assertRejects(() => read(new DOMException('', name)))
    equal((error as Error).name, name)
  }
  await assertRejects(
    () => read(new TypeError('reset')),
    Error,
    'transport: error reading a body from connection',
  )
})

test('SSE distinguishes the provider completion sentinel from ordinary EOF', async () => {
  for (let ending of ['', 'data: [DONE]\n\n', 'data: [DONE]']) {
    let done = 0
    let body = new Response('data: {"chunk":"audio"}\n\n' + ending).body!
    let events = []
    for await (let e of jsonFrames(body, fault, undefined, () => done++)) {
      events.push(e)
    }
    equal(events, [{ chunk: 'audio' }])
    equal(done, ending ? 1 : 0)
  }
})
