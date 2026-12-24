import { clock, equal, ok, test, throws } from '@yaks/testing'
import { Busy } from '@yaks/tools/errors'
import { admitted, photoRequests, resized } from './admit.ts'
import { photos } from './client.ts'
import {
  INFERENCE_TIMEOUT,
  PHOTO_BYTES,
  PHOTO_OBJECT,
  PHOTO_SOURCE,
  photoInput,
} from './protocol.ts'

let scan = (headers?: HeadersInit) =>
  new Request('http://onnx/scan?crop=true', { method: 'POST', headers })

test('inference holds its slot until a streaming reply is released', async () => {
  let sent = 0
  let { fetch: handle, idle } = admitted(() => {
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
  let stopped = false
  let stop = () => {
    stopped = true
    return Promise.resolve()
  }
  await idle(stop)
  equal(stopped, false)
  await first.body!.cancel()
  await idle(stop)
  equal(stopped, true)
  equal((await handle(scan())).status, 200)
  equal(sent, 2)
})

test('an abandoned inference slot expires without releasing its successor', async () => {
  let time = clock(0)
  let { fetch: handle } = admitted(
    () => Promise.resolve(new Response(new ReadableStream())),
    time,
  )
  let abandoned = await handle(scan())
  await time.advance(INFERENCE_TIMEOUT)
  let current = await handle(scan())
  equal(current.status, 200)
  await abandoned.body!.cancel()
  equal((await handle(scan())).status, 503)
  await current.body!.cancel()
})

test('inference waits for idle shutdown before opening the container port', async () => {
  let stopped = Promise.withResolvers<void>()
  let sent: string[] = []
  let { fetch, idle } = admitted((request) => {
    sent.push(new URL(request.url).pathname)
    return Promise.resolve(new Response(null))
  })
  let shutdown = idle(() => stopped.promise)
  let first = fetch(scan())
  equal((await fetch(scan())).status, 503)
  equal(sent, [])
  stopped.resolve()
  await shutdown
  equal((await first).status, 200)
  equal(
    (await fetch(new Request('http://onnx/index', { method: 'POST' }))).status,
    200,
  )
  equal(sent, ['/scan', '/index'])
})

test('the scan client gives a caller the inference service’s retry delay', async () => {
  let client = photos(() =>
    Promise.resolve(
      new Response(null, {
        status: 503,
        headers: { 'retry-after': '7' },
      }),
    )
  )
  let scan = client.scan({ size: 1, key: 'photo' }, false)
    [Symbol.asyncIterator]()
  let error = await throws(() => scan.next(), 'Retry in 7 seconds.')
  if (!(error instanceof Busy)) throw error
  equal(error.after, 7000)
})

test('a photo scan reopens its stored bytes after the container drops the request', async () => {
  let time = clock(0)
  let attempts: number[] = [], canceled = 0
  let face = {
    detection: { box: { x: 0, y: 0, w: 1, h: 1 }, score: 1 },
    jpeg: 'AQ==',
  }
  let fetch = photoRequests((key) => {
    equal(key, 'blobs/photo')
    return Promise.resolve({ size: 5, body: new Response('photo').body! })
  }, async (request) => {
    equal(request.headers.get(PHOTO_OBJECT), null)
    equal(new URL(request.url).search, '?crop=true')
    equal(await request.text(), 'photo')
    attempts.push(time.now())
    return attempts.length < 3
      ? new Response(
        new ReadableStream({
          cancel: () => {
            canceled++
          },
        }),
        {
          status: 500,
        },
      )
      : new Response(JSON.stringify(face) + '\n')
  }, time)
  let found = Array.fromAsync(
    photos(fetch).scan({ key: 'blobs/photo', size: 5 }, true),
  ).then((faces) => ({ faces }), (error: unknown) => ({ error }))
  await time.advance(999)
  equal(attempts, [0])
  await time.advance(1)
  await time.advance(1999)
  equal(attempts, [0, 1000])
  await time.advance(1)
  equal(await found, { faces: [face] })
  equal(attempts, [0, 1000, 3000])
  equal(canceled, 2)
})

for (let status of [422, 500, 503]) {
  test(`the photo service returns a terminal ${status} reply`, async () => {
    let time = clock(0)
    let attempts = 0
    let fetch = photoRequests(
      () => Promise.resolve({ size: 5, body: new Response('photo').body! }),
      async (request) => {
        await request.body?.cancel()
        attempts++
        return new Response(null, {
          status,
          headers: status == 503 ? { 'retry-after': '7' } : undefined,
        })
      },
      time,
    )
    let response = fetch(scan(photoInput({ key: 'photo', size: 5 }).headers))
    await time.advance(1000)
    await time.advance(2000)
    equal((await response).status, status)
    equal(attempts, status == 500 ? 3 : 1)
  })
}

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

test('a photo Images cannot read as an image goes to inference as the original', async () => {
  let sent: string[] = []
  let handle = resized(async (request) => {
    sent.push(await request.text())
    return new Response(null)
  }, {
    limit: 10,
    stream: () =>
      Promise.reject(Object.assign(new Error('not an image'), { code: 9412 })),
    remote: () => Promise.reject(new Error('expected a stored photo')),
  })
  let photo = new Request('http://onnx/scan?crop=true', {
    method: 'POST',
    headers: { [PHOTO_BYTES]: '5' },
    body: 'photo',
  })
  equal((await handle(photo)).status, 200)
  equal(sent, ['photo'])
})

test('a signed photo Images cannot read as an image goes to inference as the original', async () => {
  let sent: string[] = []
  let handle = resized(async (request) => {
    equal(request.headers.get(PHOTO_SOURCE), null)
    sent.push(await request.text())
    return new Response(null)
  }, {
    limit: 10,
    stream: () => Promise.reject(new Error('expected a remote source')),
    remote: () =>
      Promise.reject(Object.assign(new Error('not an image'), { code: 9412 })),
  })
  let photo = new Request('http://onnx/scan?crop=true', {
    method: 'POST',
    headers: {
      [PHOTO_SOURCE]: 'https://app.example/original',
      [PHOTO_BYTES]: '5',
    },
    body: 'photo',
  })
  equal((await handle(photo)).status, 200)
  equal(sent, ['photo'])
})
