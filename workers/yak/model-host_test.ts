// The executor's callbacks through `ModelHost`, over a receipts bucket that
// goes silent: the callback fails at its bound with its stall on file, and the
// executor's next one delivers.
import { addressOf } from '@yaks/blob'
import { memoryBucket } from '@yaks/blob/memory'
import { resolvers } from '@yaks/fp'
import { type Bundle, type Comp, identityEid, mint } from '@yaks/graph'
import type { Inference, InferenceKernel } from '@yaks/model'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { line } from '@yaks/query'
import { cleanup, clock, equal, test } from '@yaks/testing'
import { within } from '@yaks/workerd/defects'
import { appStore } from './directory.ts'
import type { Env } from './env.ts'
import { classes } from './facets/kernel-worker.ts'
import { HOST_STALL, RELEASE } from './inference.ts'
import { vale } from './models-probe.ts'

let film = new Uint8Array([1, 2, 3])
let artifact = await addressOf(film)
let bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
let load = await classes.ModelHost.load()

// A finished call whose receipt names one artifact, on an app of its own, and
// `calling`, a callback about it made while the bucket answers as `over` says.
let finished = async () => {
  let v = await vale(() => ({}))
  let call = mint(), session = mint(), model = 'vendor/film'
  let at = `inference/apps/${v.app.eid}/${RELEASE}/${call}/`
  let job: Inference = {
    call,
    executor: RELEASE,
    request: at + 'request',
    receipt: at + 'receipt',
  }
  let receipts = memoryBucket(), files = memoryBucket()
  receipts.held.set(
    job.request,
    bytes({
      call,
      executor: RELEASE,
      app: v.app.eid,
      provider: { name: 'openrouter', key: 'sentinel' },
      request: { call, model, items: [], tools: [] },
    }),
  )
  receipts.held.set(
    job.receipt,
    bytes({
      call,
      reply: {
        id: 'gen',
        model,
        items: [],
        cost: 0.01,
        artifacts: [{ address: artifact, size: film.length }],
      },
    }),
  )
  receipts.held.set(at + 'artifacts/' + artifact, film)
  let space = (await v.dir.space('ada'))!
  let graph = metaOf(appStore(v.env.STORE, space, v.app, v.env), KERNEL)
  await graph.apply([
    { entity: { eid: session }, session: {} },
    {
      entity: { eid: call },
      entry: { session },
      ask: { to: identityEid('model', [model]) },
      submitted: { at: new Date().toISOString() },
      inference: { executor: RELEASE, request: job.request },
    },
  ])
  await v.settled()
  let time = clock(Date.now()), rows: Bundle[] = []
  let ERRORS = {
    send: (sent: Bundle[]) => Promise.resolve(void rows.push(...sent)),
  }
  let calling = <T>(
    ask: (host: InferenceKernel<unknown>) => Promise<T>,
    over: object = {},
  ) => {
    let env = {
      ...v.env,
      CLOCK: time,
      ERRORS,
      BLOBS: files.bucket,
      MODEL_RECEIPTS: { ...receipts.bucket, ...over },
    } as unknown as Env
    let host = load({} as never, env as never) as Promise<
      InferenceKernel<unknown>
    >
    return within(
      { ERRORS },
      { request: 'ModelHost' },
      async () => ask(await host),
    ).then(
      (value) => value ?? 'answered',
      (error: Error) => error.message,
    )
  }
  return {
    job,
    time,
    files,
    bucket: receipts.bucket,
    calling,
    close: v.close,
    delivery: async () => {
      let [ask] = await graph.query(line`.entity.eid=${call}&*`, {
        trusted: true,
      })
      return [
        (ask.inference as Comp).receipt,
        (ask.cost as Comp | undefined)?.dollars,
        [...files.held].map(([key, held]) => [key.endsWith(artifact), held]),
        (await v.spent()).meter?.models,
      ]
    },
    filed: () =>
      rows.filter((row) => row.error).map((row) => {
        let { fault, tags } = row.error as {
          fault: string
          tags: Record<string, string>
        }
        return { fault, store: tags.store, call: tags.call, key: tags.key }
      }),
  }
}
type Finished = Awaited<ReturnType<typeof finished>>

// Delivered once and once more, as after a lost answer: one charge, one file.
let delivers = async ({ job, calling, delivery }: Finished) => {
  for (let _ of [1, 2]) {
    equal(await calling((host) => host.delivered(job)), 'answered')
    equal(await delivery(), [job.receipt, 0.01, [[true, film]], 0.01])
  }
}

// The bucket with the artifact's bytes coming as `feed` sends them.
let feeding = ({ bucket }: Finished, size = film.length) => {
  let feed = resolvers<ReadableStreamDefaultController<Uint8Array>>()
  return {
    feed: feed.promise,
    over: {
      get: async (key: string) =>
        key.endsWith('/artifacts/' + artifact)
          ? {
            size,
            etag: (await bucket.head(key))!.etag,
            body: new ReadableStream({ start: feed.resolve }),
          }
          : await bucket.get(key),
    },
  }
}

let silent = await finished()
test('a receipt read that hangs fails the callback with its stall filed once, and the next callback delivers', async () => {
  cleanup(silent.close)
  let { job, time, bucket, calling, filed } = silent
  let asked = resolvers<void>(), failed = ''
  let answer = calling((host) => host.delivered(job), {
    get: (key: string) => {
      if (key != job.receipt) return bucket.get(key)
      asked.resolve()
      return new Promise(() => {})
    },
  }).then((said) => failed = String(said))
  await asked.promise
  await time.advance(9_000)
  equal([failed, filed()], ['', []])
  // The read asked again after a second has until the eleventh.
  await time.advance(2_000)
  await answer
  equal(failed, 'MODEL_RECEIPTS.get did not answer')
  let stall = {
    fault: HOST_STALL,
    store: 'ada/vale',
    call: 'MODEL_RECEIPTS.get',
    key: job.receipt,
  }
  equal(filed(), [stall])
  await delivers(silent)
  equal(filed(), [stall])
})

let cut = await finished()
test('an artifact whose bytes stop arriving fails the callback with its stall filed once, and the next callback delivers', async () => {
  cleanup(cut.close)
  let { job, time, calling, filed } = cut
  let { feed, over } = feeding(cut), failed = ''
  let answer = calling((host) => host.delivered(job), over)
    .then((said) => failed = String(said))
  let sending = await feed
  sending.enqueue(film.subarray(0, 1))
  await time.advance(9_000)
  equal([failed, filed()], ['', []])
  await time.advance(1_000)
  await answer
  equal(failed, 'MODEL_RECEIPTS.get body did not answer')
  equal(filed(), [{
    fault: HOST_STALL,
    store: 'ada/vale',
    call: 'MODEL_RECEIPTS.get body',
    key: job.receipt.replace(/receipt$/, 'artifacts/') + artifact,
  }])
  await delivers(cut)
})

let erasedCall = await finished()
test('a call that finishes after its app was erased leaves nothing behind', async () => {
  cleanup(erasedCall.close)
  let { job, bucket, calling, filed, files } = erasedCall
  await bucket.delete(job.request)
  equal(await calling((host) => host.delivered(job)), 'answered')
  equal((await bucket.list({ prefix: '' })).objects, [])
  equal(files.held.size, 0)
  equal(filed(), [])
})

let slow = await finished()
test('an artifact slow to arrive is delivered, and is no stall', async () => {
  cleanup(slow.close)
  let { job, time, calling, filed, delivery } = slow
  let { feed, over } = feeding(slow)
  let answer = calling((host) => host.delivered(job), over)
  let sending = await feed
  // 27 s in all, past the 10 s one chunk has.
  for (let byte of film) {
    await time.advance(9_000)
    sending.enqueue(new Uint8Array([byte]))
  }
  equal(await answer, 'answered')
  equal(await delivery(), [job.receipt, 0.01, [[true, film]], 0.01])
  equal(filed(), [])
})

let lost = await finished()
test('a callback whose first receipt read hangs is answered by the second', async () => {
  cleanup(lost.close)
  let { job, time, bucket, calling, filed } = lost
  let asked = resolvers<void>(), reads = 0
  let answer = calling((host) => host.submitted(job), {
    get: (key: string) => {
      if (reads++) return bucket.get(key)
      asked.resolve()
      return new Promise(() => {})
    },
  })
  await asked.promise
  await time.advance(1_000)
  equal(await answer, true)
  await time.advance(20_000)
  equal([reads, filed()], [2, []])
})
