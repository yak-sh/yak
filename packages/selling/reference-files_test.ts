import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { mint, sha256 } from '@yaks/graph'
import { bucketObjects } from '@yaks/blob'
import { uploading } from '@yaks/blob/browser'
import { png } from '@yaks/blob/png'
import { expireReferences } from './reference-files.ts'
import { referenceBytes } from '@yaks/platform/reference-read'
import { referenceProbe } from './reference-probe.ts'

let root = '/pay/references/' + sha256('draft')
let file = async (pixel: number) =>
  new Blob([
    new Uint8Array(await png(1, 1, new Uint8Array([pixel, 40, 10, 255]))),
  ], { type: 'image/png' })
let a = await file(1), b = await file(2)
let binding = () => {
  let store = referenceProbe()
  let send = (path: string, init?: RequestInit) =>
    store.fetch(root + '/' + path, init)
  let ask = async (path: string, init: RequestInit) => {
    let response = await send(path, init)
    if (!response.ok) throw new Error(String(response.status))
    return response.json()
  }
  let upload = (image: Blob) => uploading(ask)(image, { parts: true })
  let image = (id: string) => send('image/' + id)
  let claim = (book: string, photos: string[]) =>
    send('claim', {
      method: 'POST',
      body: JSON.stringify({ book, photos }),
    })
  return { ...store, send, ask, upload, image, claim }
}

test('a cold photo HEAD keeps the original size when the transport fetches the body', async () => {
  let order = binding()
  let { attachment } = await order.upload(a)
  let lengths = new WeakMap<ReadableStream, number>()
  let previous = Object.getOwnPropertyDescriptor(
    globalThis,
    'FixedLengthStream',
  )
  Object.defineProperty(globalThis, 'FixedLengthStream', {
    configurable: true,
    value: class extends TransformStream {
      constructor(size: number) {
        super()
        lengths.set(this.readable, size)
      }
    },
  })
  try {
    // The edge fills a cold HEAD with GET and derives its content length
    // from the response body rather than holding the manually set header.
    let get = await order.send('image/' + attachment)
    let headers = new Headers(get.headers)
    headers.delete('content-length')
    let size = get.body && lengths.get(get.body)
    if (size != null) headers.set('content-length', String(size))
    await get.body?.cancel()
    let head = new Response(null, { status: get.status, headers })
    equal(head.status, 200)
    equal(head.headers.get('content-length'), String(a.size))
    equal(head.headers.get('cache-control'), 'private, no-store')
    equal(await head.text(), '')
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, 'FixedLengthStream', previous)
    } else Reflect.deleteProperty(globalThis, 'FixedLengthStream')
  }
})

let order = binding()
let first = await order.upload(a)
let second = await order.upload(b)
let book = mint()
test('only the order’s selected photos survive its first claim and that claim retries safely', async () => {
  let { attachment: id } = first
  let again = () => order.claim(book, [id])
  equal((await again()).status, 200)
  equal((await again()).status, 200)
  equal((await order.claim(mint(), [id])).status, 409)
  equal((await order.image(second.attachment)).status, 404)
  equal(
    (await order.send('blob/' + first.eid, { method: 'DELETE' })).status,
    409,
  )
  equal((await order.image(id)).status, 200)
  equal((await order.fetch(root, { method: 'DELETE' })).status, 200)
  equal((await order.image(id)).status, 404)
  equal(
    await referenceBytes(order.bucket, 'test', id, order.artifacts.get(id)!),
    undefined,
  )
})

let assets = binding()
let item = await assets.upload(a)
test('the same digest never grants another app or draft access to an original', async () => {
  let { attachment: id } = item
  let artwork = assets.artifacts.get(id)!
  equal(
    await referenceBytes(assets.bucket, 'elsewhere', id, artwork),
    undefined,
  )
  equal(
    await referenceBytes(assets.bucket, 'test', id, artwork),
    new Uint8Array(await a.arrayBuffer()),
  )
  let foreign = '/pay/references/' + sha256('foreign')
  equal((await assets.fetch(foreign + '/image/' + id)).status, 404)
  equal(
    (await assets.fetch(foreign + '/claim', {
      method: 'POST',
      body: JSON.stringify({ book, photos: [id] }),
    })).status,
    400,
  )
})

test('malformed or oversized photos cannot be used or left in the bucket', async () => {
  let bad = binding()
  await assertRejects(
    () => bad.upload(a.slice(0, 30, 'image/png')),
    Error,
    '415',
  )
  let result = await bad.send('blob/' + sha256('oversize'), {
    method: 'POST',
    body: JSON.stringify({ bytes: 8_000_001 }),
  })
  equal(result.status, 413)
  equal(await bucketObjects(bad.bucket).list(''), [])
})

let lost = binding()
let put = 0
await assertRejects(() =>
  uploading(async (path, init) => {
    let result = await lost.ask(path, init)
    if (init.method == 'PUT') {
      put++
      throw new TypeError('lost acknowledgement')
    }
    return result
  })(a, { parts: true }), TypeError)

test('a dropped acknowledgement resumes from accepted parts without retransmission', async () => {
  let item = await uploading((path, init) => {
    if (init.method == 'PUT') put++
    return lost.ask(path, init)
  })(a, { parts: true })
  equal(put, 1)
  equal((await lost.image(item.attachment)).status, 200)
})

let abandoned = binding()
await abandoned.upload(a)
await assertRejects(() =>
  uploading(async (path, init) => {
    let result = await abandoned.ask(path, init)
    if (init.method == 'PUT') throw new Error('tab closed')
    return result
  })(b, { parts: true }), Error)
test('expiry erases completed and incomplete photos, including recovery parts', async () => {
  let objects = bucketObjects(abandoned.bucket)
  await expireReferences(abandoned.bucket, 86_400_000)
  equal(
    (await objects.list('')).some((key) => key.includes('/retained/')),
    true,
  )
  await expireReferences(abandoned.bucket, 31 * 86_400_000)
  equal(await objects.list(''), [])
})

let late = binding()
let submitted = await late.upload(a)
let stamped = async () =>
  Math.max(...Object.values(await bucketObjects(late.bucket).uploaded('')))
let uploaded = await stamped()
await late.claim(mint(), [submitted.attachment])
let claimed = await stamped()
test('submitting an older draft gives its order a full lifetime for production', async () => {
  let life = 30 * 86_400_000
  await expireReferences(late.bucket, uploaded + life)
  equal((await late.image(submitted.attachment)).status, 200)
  await expireReferences(late.bucket, claimed + life)
  equal((await late.image(submitted.attachment)).status, 404)
})
