// The service interface freezes instance identity and keeps transient binding
// errors from being mistaken for an acknowledged submission.
import { equal, test, throws } from '@yaks/testing'
import type { Bucket } from '@yaks/blob'
import type { FrozenInference } from '@yaks/model'
import {
  admission,
  type Env,
  host,
  type Plugin,
  RELEASE,
  run,
  submit,
} from './worker.ts'
import { activated, fingerprint, reusable } from './wrangler.ts'

let job = {
  call: 'original-ask',
  executor: RELEASE,
  request: `inference/${RELEASE}/original-ask/request`,
  receipt: `inference/${RELEASE}/original-ask/receipt`,
}
let fixture = () => {
  let record: FrozenInference = {
    call: job.call,
    executor: RELEASE,
    provider: { name: 'echo', key: 'sentinel', with: { tone: 'dry' } },
    request: { model: 'example', items: [], tools: [] },
  }
  let objects = new Map([[job.request, JSON.stringify(record)]])
  let created = new Set<string>()
  let env: Env = {
    RECEIPTS: {
      get: (key) => {
        let body = objects.get(key)
        return Promise.resolve(
          body === undefined ? null : {
            arrayBuffer: () =>
              Promise.resolve(new TextEncoder().encode(body).buffer),
          },
        )
      },
      put: (key, body) => {
        objects.set(key, String(body))
        return Promise.resolve()
      },
      delete: (key) => Promise.resolve(void objects.delete(String(key))),
    } as Pick<Bucket, 'head' | 'get' | 'put' | 'delete'>,
    INFERENCES: {
      create: ({ id }) => {
        if (created.has(id)) return Promise.reject(Error('exists'))
        created.add(id)
        return Promise.resolve({ id })
      },
      get: (id) =>
        Promise.resolve({
          status: () =>
            created.has(id)
              ? Promise.resolve({ status: 'running' })
              : Promise.reject(Error('missing')),
        }),
    },
    KERNEL: {} as NonNullable<Env['KERNEL']>,
  }
  return { env, created, objects }
}

test('repeated Workflow submission keeps the original ask instance', async () => {
  let { env, created } = fixture()
  await submit(env, job)
  await submit(env, job)
  equal([...created], [job.call])
})

test('lost Workflow creation acknowledgement finds the accepted instance', async () => {
  let { env, created } = fixture()
  env.INFERENCES.create = ({ id }) => {
    created.add(id)
    return Promise.reject(Error('lost acknowledgement'))
  }
  await submit(env, job)
  equal([...created], [job.call])
})

test('a published executor release can only reuse its immutable bundle', async () => {
  let hash = 'a'.repeat(64)
  equal(reusable(hash, []), false)
  equal(
    reusable(hash, [{
      annotations: { 'workers/message': `model-bundle:${hash}` },
    }]),
    true,
  )
  await throws(() =>
    reusable('b'.repeat(64), [{
      annotations: { 'workers/message': `model-bundle:${hash}` },
    }])
  )
  await throws(() => reusable(hash, [{}]))
  let version = (bundle: string, created_on: string) => ({
    annotations: { 'workers/message': `model-bundle:${bundle}` },
    metadata: { created_on },
  })
  let finished = [
    version('b'.repeat(64), '2026-12-10T14:47:14Z'),
    version(hash, '2026-12-10T14:48:35Z'),
  ]
  equal(reusable(hash, finished), true)
  await throws(() => reusable('b'.repeat(64), finished))
})

test('an executor cannot be published before its receipt host is bound', async () => {
  for (
    let services of [undefined, [], [{ binding: 'KERNEL', service: 'yak' }]]
  ) {
    await throws(() => activated({ services }), 'ModelHost')
  }
  activated({
    services: [{ binding: 'KERNEL', service: 'yak', entrypoint: 'ModelHost' }],
  })
})

test('exhausted Workflow recovery delivers and reports a terminal receipt', async () => {
  let { env, objects } = fixture()
  let completed: string[] = []
  let mediaKey = `inference/${RELEASE}/${job.call}/media`
  objects.set(mediaKey, '{"complete":true,"id":"provider-result"}')
  env.KERNEL!.delivered = (delivered) => {
    equal(delivered, job)
    equal(JSON.parse(objects.get(job.receipt)!).failure.interrupted, true)
    completed.push('delivered')
    return Promise.resolve()
  }
  env.KERNEL!.report = (_job, failure) => {
    equal(failure.reason, 'artifact storage unavailable')
    completed.push('reported')
    return Promise.resolve()
  }
  let receipt = await run(env, job, {
    do: (name, _config, callback) =>
      name === 'generation'
        ? Promise.reject(Error('artifact storage unavailable'))
        : callback(),
  }, [])
  equal(receipt, job.receipt)
  equal(completed, ['delivered', 'reported'])
  equal(objects.get(mediaKey), '{"complete":true,"id":"provider-result"}')
})

test('exhausted delivery reports its failure while retaining the complete answer', async () => {
  let { env, objects } = fixture()
  let saved = {
    call: job.call,
    reply: { id: 'answer', model: 'example', items: [] },
  }
  objects.set(job.receipt, JSON.stringify(saved))
  let reported: string[] = []
  env.KERNEL!.report = (_job, failure) => {
    reported.push(failure.reason)
    return Promise.resolve()
  }
  await throws(() =>
    run(env, job, {
      do: (name, _config, callback) =>
        name === 'generation'
          ? Promise.resolve(job.receipt) as ReturnType<typeof callback>
          : name === 'delivery'
          ? Promise.reject(Error('kernel unavailable'))
          : callback(),
    }, []), 'kernel unavailable')
  equal(reported, ['kernel unavailable'])
  equal(JSON.parse(objects.get(job.receipt)!), saved)
})

test('the RPC submission result preserves a budget refusal as a local ModelError', async () => {
  let { env } = fixture()
  env.KERNEL!.claim = () =>
    Promise.resolve({
      refused: { code: 'limit', reason: 'Account budget spent' },
    })
  await throws(() => host(env, []).claim(job), /Account budget spent/)
  env.KERNEL!.claim = () => Promise.resolve({ claimed: false })
  equal(await host(env, []).claim(job), false)
})

test('a frozen call is served by the plugin serving its provider, lent its key and options', async () => {
  let { env } = fixture()
  env.KERNEL!.grants = () => Promise.resolve([])
  let lent: unknown[] = []
  let plugin = (name: string, options = {}): Plugin => ({
    facet: {
      providers: (l, given) => ({
        [name]: Object.assign(async () => {
          lent.push([name, await l.key(name), given])
          return { id: 'r', model: 'example', items: [] }
        }),
      }),
    },
    with: options,
  })
  let model = await host(env, [
    plugin('other'),
    plugin('echo', { tone: 'wet', loud: true }),
  ])
    .model(job)
  await model({ model: 'example', items: [], tools: [] })
  equal(lent, [['echo', 'sentinel', { tone: 'dry', loud: true }]])
  await throws(
    () => host(env, [plugin('other')]).model(job),
    'No provider echo',
  )
})

test('a frozen call reads its sourced images again through the kernel', async () => {
  let { env, objects } = fixture()
  let image = { kind: 'image' as const, mediaType: 'image/png', label: 'photo' }
  let record = JSON.parse(objects.get(job.request)!) as FrozenInference
  record.request.items = [{ ...image, source: 'original', size: 3 }]
  objects.set(job.request, JSON.stringify(record))
  let asked: unknown[] = []
  env.KERNEL!.read = (call, source) => {
    asked.push([call.call, source])
    return Promise.resolve(Uint8Array.of(1, 2, 3))
  }
  equal((await host(env, []).request(job)).items, [
    { ...image, source: 'original', bytes: Uint8Array.of(1, 2, 3) },
  ])
  equal(asked, [[job.call, 'original']])
})

test('a bundle hashes the same wherever wrangler wrote it', async () => {
  let bundle = async (dir: string, js = 'run()') => {
    let at = await Deno.makeTempDir()
    await Deno.writeTextFile(`${at}/index.js`, js)
    await Deno.writeTextFile(`${at}/README.md`, `Bundled into ${dir}`)
    await Deno.writeTextFile(`${at}/index.js.map`, `{"sourceRoot":"${dir}"}`)
    try {
      return await fingerprint(at)
    } finally {
      await Deno.remove(at, { recursive: true })
    }
  }
  equal(await bundle('/tmp/a'), await bundle('/tmp/b'))
  equal(await bundle('/tmp/a') == await bundle('/tmp/a', 'other()'), false)
})

// What each piece of work saw running beside it, admitted by `weights`.
let beside = async (weights: number[]) => {
  let admit = admission(10)
  let running = new Set<number>()
  let seen: Set<number>[] = weights.map(() => new Set())
  await Promise.all(weights.map((weight, i) =>
    admit(weight, async () => {
      for (let j of running) seen[i].add(j), seen[j].add(i)
      running.add(i)
      await new Promise((done) => setTimeout(done, 5))
      running.delete(i)
    })
  ))
  return seen.map((s) => [...s].sort())
}

test('heavy work runs alone in an isolate, and light work side by side', async () => {
  equal(await beside([1, 1, 1]), [[1, 2], [0, 2], [0, 1]])
  equal(await beside([15, 15]), [[], []])
  equal(await beside([6, 6]), [[], []])
  equal(await beside([6, 1]), [[1], [0]])
})
