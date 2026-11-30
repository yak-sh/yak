import { equal, ok, test } from '@yaks/testing'
import { admitted, resized } from './admit.ts'
import { PHOTO_BYTES, PHOTO_SOURCE } from './protocol.ts'

let scan = (headers?: HeadersInit) =>
  new Request('http://onnx/scan?crop=true', { method: 'POST', headers })

test('inference holds its slot until a streaming reply is released', async () => {
  let sent = 0
  let handle = admitted(() => {
    sent++
    return Promise.resolve(
      new Response(sent == 1 ? new ReadableStream() : null),
    )
  })
  let first = await handle(scan())
  let busy = await handle(scan())
  equal(busy.status, 503)
  ok(Number(busy.headers.get('retry-after')) > 0)
  equal(sent, 1)
  await first.body!.cancel()
  equal((await handle(scan())).status, 200)
  equal(sent, 2)
})

test('a signed original is transformed and only the derivative reaches inference', async () => {
  let source = new URL('https://app.example/original')
  let box = '{"x":0.25,"y":0.15,"w":0.2,"h":0.25}'
  let handle = resized(async (request) => {
    equal(request.headers.get(PHOTO_SOURCE), null)
    equal(request.headers.get(PHOTO_BYTES), String('derivative'.length))
    equal(request.headers.get('x-yak-face-box'), box)
    equal(await request.text(), 'derivative')
    return new Response(null)
  }, {
    limit: 10,
    stream: () => Promise.reject(new Error('expected a remote source')),
    remote: (url) => {
      equal(url.href, source.href)
      return Promise.resolve(
        new Response('derivative', {
          headers: { 'content-type': 'image/webp' },
        }),
      )
    },
  })
  equal(
    (await handle(scan({
      [PHOTO_SOURCE]: source.href,
      'x-yak-face-box': box,
    }))).status,
    200,
  )
})
