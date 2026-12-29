import { bucketObjects } from '@yaks/blob'
import { sha256 } from '@yaks/graph/sha256'
import { open } from '@yaks/sqlite/db'
import { equal, test } from '@yaks/testing'
import { fileBlobs } from './blobs.ts'
import { fileBucket } from './bucket.ts'
import { memory } from './memory.ts'

let made = () => {
  let files = fileBlobs(`${memory()}/files`)
  let bucket = fileBucket(files, () => open(':memory:'), () => 5)
  return { files, bucket, objects: bucketObjects(bucket) }
}
let text = async (objects: ReturnType<typeof made>['objects'], key: string) => {
  let bytes = await objects.read(key)
  return bytes && new TextDecoder().decode(bytes)
}

let put = made()
test('an object is read back whole or in part, under its digest', async () => {
  let { bucket, objects } = put
  await objects.put('a/b/', { stream: new Blob(['hello']).stream(), size: 5 })
  equal(await text(objects, 'a/b/'), 'hello')
  equal((await bucket.list({ prefix: 'a/' })).objects, [{
    key: 'a/b/',
    size: 5,
    etag: sha256('hello'),
    uploaded: new Date(5),
  }])
  let part = await bucket.get('a/b/', { range: { offset: 1, length: 3 } })
  equal(await new Response(part!.body).text(), 'ell')
  equal(await bucket.get('a/b'), null)
})

let shared = made()
await shared.bucket.put('one', 'same')
await shared.bucket.copy('one', 'two')
test('a file goes with the last key that names it', async () => {
  let { files, bucket, objects } = shared, sha = sha256('same')
  await bucket.delete('one')
  equal(await text(objects, 'two'), 'same')
  await bucket.put('two', 'other')
  equal(await files.has(sha), false)
  equal(await text(objects, 'two'), 'other')
})

let listed = made()
for (let key of ['b/2', 'a', 'b/1', 'b/3', 'c']) {
  await listed.bucket.put(key, '')
}
test('a prefix is listed in key order, a page at a time', async () => {
  let first = await listed.bucket.list({ prefix: 'b/', limit: 2 })
  equal(first.objects.map(({ key }) => key), ['b/1', 'b/2'])
  let { objects, truncated } = await listed.bucket.list({
    prefix: 'b/',
    cursor: first.cursor,
  })
  equal([objects.map(({ key }) => key), truncated], [['b/3'], false])
})

let swapped = made()
test('a conditional put lands only over the version it names', async () => {
  let { objects, files } = swapped
  let bytes = (s: string) => new TextEncoder().encode(s)
  equal(await objects.swap('k', bytes('one'), null), true)
  equal(await objects.swap('k', bytes('two'), null), false)
  equal(await files.has(sha256('two')), false)
  equal(await objects.swap('k', bytes('two'), sha256('one')), true)
  equal(await text(objects, 'k'), 'two')
})
