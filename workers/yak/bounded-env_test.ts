// An effect the kernel runs for a store's worker, its bucket never answering:
// how long it is waited on, what is filed, and that it can be made again.
import { memoryMultipart, PIECE } from '@yaks/blob'
import { memoryBucket } from '@yaks/blob/memory'
import { resolvers } from '@yaks/fp'
import { overlaid } from '@yaks/host/config'
import type { Bundle } from '@yaks/graph'
import { r2RawObjects } from '@yaks/platform/bucket'
import { clock, equal, test } from '@yaks/testing'
import { within } from '@yaks/workerd/defects'
import { boundedEnv, EFFECT_STALL } from '@yaks/workerd/bounded-env'
import type { Env } from './env.ts'

let film = new Uint8Array(PIECE + 1)
let page = 'staging/page'

// `work` over a kernel whose files are in `BLOBS`: how it ended, and the
// stalls filed.
let rig = (BLOBS: object) => {
  let time = clock(Date.now()), rows: Bundle[] = []
  let ERRORS = {
    send: (batch: Bundle[]) => Promise.resolve(void rows.push(...batch)),
  }
  let bound = { CLOCK: time, ERRORS, BLOBS } as unknown as Env
  let run = (work: (env: Env) => Promise<unknown>) =>
    within(
      bound,
      { request: 'relay' },
      () => work(boundedEnv(bound)).then(() => 'done', (e: Error) => e.message),
    )
  let filed = () =>
    rows.filter((row) => row.error).map((row) => {
      let { fault, tags } = row.error as {
        fault: string
        tags: Record<string, string>
      }
      return { fault, call: tags.call, key: tags.key }
    })
  return { bound, time, run, filed }
}

for (
  let [hangs, wait] of [
    ['createMultipartUpload', 30_000],
    // A part is 8 MiB, at 1 MB a second past the 30 s.
    ['uploadPart', 38_389],
    ['complete', 30_000],
  ] as const
) {
  test(`a large upload whose ${hangs} hangs fails with its stall filed each time, and can be made again`, async () => {
    let { bucket, held } = memoryBucket()
    let multipart = memoryMultipart(bucket.put)
    let asked = resolvers<void>()
    let hang = () => {
      asked.resolve()
      return new Promise<never>(() => {})
    }
    let stuck: Partial<typeof multipart> = hangs == 'createMultipartUpload'
      ? { [hangs]: hang }
      : {
        resumeMultipartUpload: (key, id) => {
          let up = multipart.resumeMultipartUpload(key, id)
          return {
            ...up,
            // Its last part, a byte, lands: only the full one hangs.
            ...hangs == 'complete' ? { complete: hang } : {
              uploadPart: (n, bytes) =>
                n == 1 ? hang() : up.uploadPart(n, bytes),
            },
          }
        },
      }
    let { bound, time, run, filed } = rig({ ...bucket, ...multipart, ...stuck })
    let upload = (env: Env) =>
      r2RawObjects(env.BLOBS).put('film', { stream: new Blob([film]).stream() })
    let call = hangs == 'createMultipartUpload'
      ? `BLOBS.${hangs}`
      : `BLOBS.resumeMultipartUpload ${hangs}`
    let stall = { fault: EFFECT_STALL, call, key: 'film' }
    for (let n of [1, 2]) {
      asked = resolvers<void>()
      let ended = run(upload)
      await asked.promise
      await time.advance(wait - 1_000)
      equal(filed().length, n - 1)
      await time.advance(1_000)
      equal(await ended, `${call} did not answer`)
      equal(filed(), Array.from({ length: n }, () => stall))
    }
    bound.BLOBS = { ...bucket, ...multipart } as unknown as Env['BLOBS']
    equal(await run(upload), 'done')
    equal(held.get('film')?.length, film.length)
  })
}

// A bucket's put of a stream, taking a chunk each time `take` is called and
// answering at `answer`.
let taking = () => {
  let { bucket } = memoryBucket()
  let reader = resolvers<ReadableStreamDefaultReader<Uint8Array>>()
  let answered = resolvers<null>()
  return {
    stuck: {
      ...bucket,
      put: (_key: string, value: ReadableStream<Uint8Array>) => {
        reader.resolve(value.getReader())
        return answered.promise
      },
    },
    asked: reader.promise,
    take: async () => (await (await reader.promise).read()).done,
    answer: () => answered.resolve(null),
  }
}
let paging = (env: Env) =>
  r2RawObjects(env.BLOBS).put(page, {
    stream: new ReadableStream({
      start: (controller) => {
        for (let n of [1, 2, 3]) controller.enqueue(new Uint8Array([n]))
        controller.close()
      },
    }),
    size: 3,
  })

for (let taken of [0, 1, 3]) {
  let when = taken == 3 ? 'never answers for' : `takes ${taken} chunks of`
  test(`a bucket that ${when} a streamed put fails it with its stall filed`, async () => {
    let { stuck, asked, take } = taking()
    let { time, run, filed } = rig(stuck)
    let ended = run(paging)
    await asked
    // Each chunk taken in time gives the bucket its whole wait again.
    for (let n = 0; n < taken; n++) {
      await time.advance(29_000)
      equal(await take(), false)
    }
    if (taken == 3) equal(await take(), true)
    await time.advance(29_000)
    equal(filed(), [])
    await time.advance(1_000)
    equal(await ended, 'BLOBS.put did not answer')
    equal(filed(), [{ fault: EFFECT_STALL, call: 'BLOBS.put', key: page }])
  })
}

test('a bucket slow to take a streamed put, but never past its bound, is no stall', async () => {
  let { stuck, take, asked, answer } = taking()
  let { time, run, filed } = rig(stuck)
  let ended = run(paging)
  await asked
  for (let n = 0; n < 3; n++) {
    await time.advance(29_000)
    equal(await take(), false)
  }
  equal(await take(), true)
  await time.advance(29_000)
  answer()
  equal([await ended, filed()], ['done', []])
})

test('a source slow to bring a streamed put its chunks is no stall of the bucket', async () => {
  let feed!: ReadableStreamDefaultController<Uint8Array>
  let stream = new ReadableStream<Uint8Array>({
    start: (controller) => void (feed = controller),
  })
  let { stuck, take, asked, answer } = taking()
  let { time, run, filed } = rig(stuck)
  let ended = run((env) =>
    r2RawObjects(env.BLOBS).put(page, { stream, size: 3 })
  )
  await asked
  for (let n = 0; n < 3; n++) {
    let taken = take()
    await time.advance(60_000)
    feed.enqueue(new Uint8Array([n]))
    equal(await taken, false)
  }
  let last = take()
  await time.advance(60_000)
  feed.close()
  equal(await last, true)
  answer()
  equal([await ended, filed()], ['done', []])
})

for (
  let [says, takes, filed] of [
    [
      'a queue send that lands after 14 s, behind other calls, is no stall',
      14_000,
      [],
    ],
    ['a queue send that never lands is filed at 30 s', null, [
      [EFFECT_STALL, 'ERRORS.send'],
    ]],
  ] as const
) {
  test(says, async () => {
    let { bound, time, run, filed: held } = rig({})
    let stalls = () => held().map(({ fault, call }) => [fault, call])
    let { send } = bound.ERRORS!, first = true
    bound.ERRORS = {
      send: (rows) => {
        if (!first) return send(rows)
        first = false
        return new Promise((done) => {
          if (takes) time.after(takes, () => done())
        })
      },
    }
    let ended = run((env) => env.ERRORS!.send([]))
    await time.advance(takes ?? 29_000)
    equal(stalls(), [])
    if (!takes) await time.advance(1_000)
    equal(await ended, takes ? 'done' : 'ERRORS.send did not answer')
    equal(stalls(), filed.map((stall) => [...stall]))
  })
}

test('an env laid over a bounded one files a stall once', async () => {
  let { bound, time, run, filed } = rig({})
  let { send } = bound.ERRORS!, first = true
  bound.ERRORS = {
    send: (rows) => {
      if (!first) return send(rows)
      first = false
      return new Promise(() => {})
    },
  }
  let ended = run((env) =>
    boundedEnv(overlaid(env, () => ({}))).ERRORS!.send([])
  )
  await time.advance(30_000)
  equal(await ended, 'ERRORS.send did not answer')
  equal(filed().length, 1)
})
