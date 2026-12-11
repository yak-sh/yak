// A page's `./api/blob/zip`, through the whole kernel (probe.ts `kernel`):
// an album's uploads handed as one zip from the app's bucket, read as the
// caller, and the rest of a download cut off part way.
import { unzipSync } from 'fflate'
import { equal } from '@yaks/testing'
import { test } from '@yaks/testing'
import { connector, kernel, seed, unique } from './probe.ts'

let k = await kernel()
let slug = unique('wedding')
let them = await seed(k, [{ slug, apps: ['photos'] }])
let host = `${slug}.yaks.app`
let photo = (n: number, seed: number) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 13 + seed) & 0xff)
let files = { 'first dance.jpg': photo(4000, 1), 'cake.jpg': photo(900, 2) }
for (let [name, bytes] of Object.entries(files)) {
  let sent = await k.at(host, '/photos/api/blob', {
    method: 'POST',
    headers: {
      cookie: them.cookie,
      'content-type': 'image/jpeg',
      'x-yak-name': encodeURIComponent(name),
    },
    body: bytes,
  })
  equal(sent.status, 200)
}
await connector(k, them.cookie).tool('app_set', {
  space: slug,
  app: 'photos',
  access: 'private',
})
let album = '/photos/api/blob/zip?q=.attachment&name=Our%20wedding'
let get = (headers: HeadersInit = {}) =>
  k.at(host, album, { headers: { cookie: them.cookie, ...headers } })
let whole = await get()
let zipped = new Uint8Array(await whole.clone().arrayBuffer())

test("an app's uploads download as one zip under their names", () => {
  equal(whole.status, 200)
  equal(whole.headers.get('cache-control'), 'private, no-cache')
  let out = unzipSync(zipped)
  equal(Object.keys(out).sort(), Object.keys(files).sort())
  for (let [name, bytes] of Object.entries(files)) equal(out[name], bytes)
})

test('the rest of an album download comes after a cut', async () => {
  let rest = await get({
    range: 'bytes=2000-',
    'if-range': whole.headers.get('etag')!,
  })
  equal(rest.status, 206)
  equal(new Uint8Array(await rest.arrayBuffer()), zipped.slice(2000))
})

test("a private app's album is not a stranger's", async () => {
  let answer = await k.at(host, album)
  equal(answer.status, 401)
  await answer.body?.cancel()
})
