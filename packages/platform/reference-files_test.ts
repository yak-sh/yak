import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { mint, sha256 } from '@yaks/graph'
import { bucketObjects } from '@yaks/blob'
import { uploading } from '@yaks/blob/browser'
import { png } from '@yaks/blob/png'
import { expireReferences, referenceBytes } from './reference-files.ts'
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

test('photo metadata keeps the original size across HTTP without a response body', async () => {
  let order = binding()
  let { attachment } = await order.upload(a)
  await using server = Deno.serve({
    hostname: '127.0.0.1',
    port: 0,
    onListen: () => {},
  }, (request) =>
    order.fetch(new URL(request.url).pathname, {
      method: request.method,
    }))
  let photo = `http://127.0.0.1:${server.addr.port}${root}/image/${attachment}`
  let response = await fetch(photo, { method: 'HEAD' })
  equal(response.status, 200)
  equal(response.headers.get('content-length'), String(a.size))
  equal(response.headers.get('cache-control'), 'private, no-store')
  equal(await response.text(), '')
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
