import { assertEquals, assertRejects } from '@std/assert'
import { clock, test } from '@yaks/testing'
import { assetBytes } from './asset-bytes.ts'

let asset = { sha: 'abc', type: 'text/javascript' }
let req = new Request('https://app.test/file.js')
let file = () => ({ size: 3, body: new Blob(['abc']).stream() })
let unused = () => Promise.reject(new Error('unexpected metadata read'))

test('a released asset recovers when its first bucket read never answers', async () => {
  let calls = 0
  let time = clock()
  let lost = Promise.withResolvers<ReturnType<typeof file>>()
  let result = assetBytes(req, asset, 'private', {
    whole: () => ++calls == 1 ? lost.promise : Promise.resolve(file()),
    open: unused,
  }, {
    clock: time,
    hold: () => {},
    failed: (e) => {
      throw e
    },
  })

  await time.advance(499)
  assertEquals(calls, 1)
  await time.advance(1)
  let answer = await result
  assertEquals(await answer.text(), 'abc')
  assertEquals(calls, 2)
  assertEquals(time.pending(), 0)

  let canceled = false
  lost.resolve({
    size: 3,
    body: new ReadableStream({ cancel: () => void (canceled = true) }),
  })
  await time.advance(0)
  assertEquals(canceled, true)
})

test('two lost bucket reads fail before the request response deadline', async () => {
  let time = clock()
  let calls = 0
  let lost = new Promise<never>(() => {})
  let result = assetBytes(req, asset, 'public', {
    whole: () => {
      calls++
      return lost
    },
    open: unused,
  }, {
    clock: time,
    hold: () => {},
    failed: (e) => {
      throw e
    },
  })
  let failed = assertRejects(() => result, Error, 'did not open')
  await time.advance(500)
  await time.advance(4_500)
  await failed
  assertEquals(calls, 2)
  assertEquals(time.pending(), 0)
})

test('cached release bytes keep the type and cache policy of each admission', async () => {
  let held: { url: string; bytes: string; headers: Headers } | undefined
  let fills: Promise<void>[] = []
  let gets = 0
  let shelf = {
    cache: {
      match: (req: Request) =>
        Promise.resolve(
          held?.url == req.url
            ? new Response(held.bytes, { headers: held.headers })
            : undefined,
        ),
      put: async (req: Request, answer: Response) => {
        held = {
          url: req.url,
          bytes: await answer.text(),
          headers: answer.headers,
        }
      },
    },
    hold: (fill: Promise<void>) => fills.push(fill),
    failed: (e: unknown) => {
      throw e
    },
  }
  let bytes = {
    whole: () => {
      gets++
      return Promise.resolve(file())
    },
    open: unused,
  }
  let first = await assetBytes(req, asset, 'public', bytes, shelf)
  assertEquals(await first.text(), 'abc')
  await Promise.all(fills)
  let second = await assetBytes(
    req,
    { ...asset, type: 'text/css' },
    'private',
    bytes,
    shelf,
  )
  assertEquals(await second.text(), 'abc')
  assertEquals(second.headers.get('content-type'), 'text/css')
  assertEquals(second.headers.get('cache-control'), 'private')
  assertEquals(second.headers.get('etag'), '"abc"')
  assertEquals(gets, 1)
})
