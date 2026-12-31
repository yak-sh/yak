import { equal, test } from '@yaks/testing'
import { serving, Stopped } from './compile.ts'
import { DIGEST, KILLED, opened, REPLACED, UNKNOWN } from './container.ts'
import { forwarded } from './forward.ts'

test('compiler jobs carry the kernel catalog and preserve container answers', async () => {
  let catalog = '{"toolkit":"this kernel"}'
  let ask = '{"pages":["main.ts"]}'
  let job = `{"ask":${ask},"catalog":${catalog}}`
  let response = Response.json({ errors: ['main.ts: unexpected token'] })
  let send = async (req: Request) => {
    equal(req.url, 'http://compiler/')
    equal(req.headers.get('content-type'), 'application/json')
    equal(await req.text(), job)
    return response
  }
  let answer = await forwarded(
    new Request('http://binding/', {
      method: 'POST',
      headers: { 'x-yak-compiler-job': '1' },
      body: job,
    }),
    send,
  )
  equal(
    [answer.status, await answer.json()],
    [200, { errors: ['main.ts: unexpected token'] }],
  )
  // The call to the compiler, its object's wake included, is timed.
  equal(
    /^compiler_call;dur=\d/.test(answer.headers.get('server-timing')!),
    true,
  )
  equal(
    (await forwarded(
      new Request('http://binding/', {
        method: 'POST',
        body: ask,
      }),
      send,
    )).status,
    // An older kernel must never compile against a guessed toolkit catalog.
    400,
  )
  equal(
    (await forwarded(new Request('http://binding/'), send)).status,
    405,
  )
})

// The answers `send` gives in turn, a function being a throw, and the jobs it
// was sent.
let compiler = (...answers: (number | Response | (() => never))[]) => {
  let jobs: string[] = []
  let retries: boolean[] = []
  let send = async (req: Request, retry: boolean) => {
    retries.push(retry)
    jobs.push(await req.text())
    let next = answers.shift()!
    return typeof next == 'number'
      ? new Response(`${next}`, { status: next })
      : typeof next == 'function'
      ? next()
      : next
  }
  return { jobs, send, retries }
}

let job = () =>
  new Request('http://binding/', {
    method: 'POST',
    headers: { 'x-yak-compiler-job': '1' },
    body: '{"ask":{}}',
  })

let reset = () => {
  throw Object.assign(new Error('Durable Object reset'), { retryable: true })
}

test('a compile the compiler restarted under is sent once more, whole', async () => {
  for (let first of [REPLACED, reset]) {
    let { jobs, send, retries } = compiler(first, 200)
    let answer = await forwarded(job(), send)
    equal(answer.status, 200)
    equal(
      /^compiler_retry;dur=[\d.]+, compiler_call;dur=/.test(
        answer.headers.get('server-timing')!,
      ),
      true,
    )
    equal(jobs, ['{"ask":{}}', '{"ask":{}}'])
    equal(retries, [false, true])
  }
  let { jobs, send } = compiler(REPLACED, REPLACED)
  equal((await forwarded(job(), send)).status, REPLACED)
  equal(jobs.length, 2)
})

test('a killed container sends the job to a replacement once', async () => {
  let recovered = compiler(KILLED, 200)
  equal((await forwarded(job(), recovered.send)).status, 200)
  equal(recovered.jobs, ['{"ask":{}}', '{"ask":{}}'])
  equal(recovered.retries, [false, true])

  let exhausted = compiler(KILLED, KILLED, 200)
  equal((await forwarded(job(), exhausted.send)).status, KILLED)
  equal(exhausted.retries, [false, true])
})

test('a lost esbuild subprocess retries without diagnosing a memory limit', async () => {
  let stopped = serving(() =>
    Promise.reject(
      new Stopped("esbuild's process ended while building __pack.js"),
    )
  )
  let tries: boolean[] = []
  let answer = await forwarded(job(), (req, retry) => {
    tries.push(retry)
    return stopped(req)
  })
  equal(tries, [false, true])
  equal(answer.status, REPLACED)
  equal(await answer.text(), "esbuild's process ended while building __pack.js")
})

test('a job the compiler does not know is answered as unknown, never compiled', async () => {
  let compiled = 0
  let serve = serving(() => (compiled++, Promise.reject(new Error('compiled'))))
  let answer = await serve(
    new Request('http://compiler/', {
      method: 'POST',
      body: JSON.stringify({ later: {} }),
    }),
  )
  equal([answer.status, compiled], [UNKNOWN, 0])
  equal(answer.headers.has(DIGEST), true)
})

test("every compile's answer is sealed with its body's digest", async () => {
  let built = {
    worker: { main: 'worker.js', code: 'export default {}' },
    timing: {},
  }
  let serve = serving(() => Promise.resolve(built as never))
  let answer = await serve(
    new Request('http://compiler/', {
      method: 'POST',
      body: JSON.stringify({ ask: {}, catalog: {} }),
    }),
  )
  let bytes = await opened(answer)
  equal(JSON.parse(new TextDecoder().decode(bytes!)).worker, built.worker)
})

test('unrelated compiler failures are returned without replaying the job', async () => {
  let failed = compiler(500, 200)
  equal((await forwarded(job(), failed.send)).status, 500)
  equal(failed.retries, [false])
  let broke = compiler(() => {
    throw new Error('broke')
  }, 200)
  let thrown = await forwarded(job(), broke.send).catch((e) => e.message)
  equal([thrown, broke.jobs.length], ['broke', 1])
})

test('a lost container connection retries the same compile once', async () => {
  let lost = () =>
    new Response('Container suddenly disconnected, try again', { status: 500 })
  let recovered = compiler(lost(), 200)
  equal((await forwarded(job(), recovered.send)).status, 200)
  equal(recovered.jobs, ['{"ask":{}}', '{"ask":{}}'])
  let failed = compiler(lost(), lost())
  let answer = await forwarded(job(), failed.send)
  equal(answer.status, 500)
  equal(await answer.text(), 'Container suddenly disconnected, try again')
  equal(failed.jobs.length, 2)
})

test('a slow compiler answer logs only fixed timing metrics without reading the body', async () => {
  let now = 0
  let logs: unknown[] = []
  let answer = await forwarded(job(), (_req, retry) => {
    now += 20_000
    return Promise.resolve(
      retry
        ? new Response('compiled', {
          headers: {
            'server-timing':
              'compiler_unknown;dur=9, compiler_container;dur=1234, ' +
              'compiler_registry;dur=12.5;desc="private", compiler_package;dur=1000',
          },
        })
        : new Response('replaced', { status: REPLACED }),
    )
  }, { now: () => now, slow: (details) => logs.push(details) })
  equal(logs, [{
    status: 200,
    retry: 20_000,
    call: 20_000,
    stages: { container: 1234, registry: 12.5, package: 1000 },
  }])
  equal(await answer.text(), 'compiled')
  equal(
    answer.headers.get('server-timing')?.includes(
      'compiler_retry;dur=20000.000',
    ),
    true,
  )
  await forwarded(job(), () => Promise.resolve(new Response()), {
    now: () => now,
    slow: (details) => logs.push(details),
  })
  equal(logs.length, 1)
})

test('the container times package and pack answers without changing their sealed bodies', async () => {
  let serve = serving()
  let post = (body: unknown) =>
    serve(
      new Request('http://compiler/', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    )
  let pkg = await post({
    package: {
      name: 'kit',
      version: '1.0.0',
      toolkit: {
        version: '1.0.0',
        files: {
          'package.json': '{"type":"module","main":"index.js"}',
          'index.js': 'export let n = 1',
        },
      },
    },
    origin: 'https://yaks.app',
  })
  equal(pkg.status, 200)
  equal(
    /compiler_package_modules;dur=\d/.test(pkg.headers.get('server-timing')!),
    true,
  )
  equal(/compiler_package;dur=\d/.test(pkg.headers.get('server-timing')!), true)
  let text = (bytes: Uint8Array | null) => new TextDecoder().decode(bytes!)
  equal(typeof JSON.parse(text(await opened(pkg))).entries.kit, 'string')

  let pack = await post({
    pack: { roots: ['index.js'], modules: { 'index.js': 'export let n = 1' } },
  })
  equal(pack.status, 200)
  equal(/compiler_pack;dur=\d/.test(pack.headers.get('server-timing')!), true)
  equal(
    typeof JSON.parse(text(await opened(pack))).entries['index.js'],
    'string',
  )
})
