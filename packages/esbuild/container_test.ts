import { equal, test } from '@yaks/testing'
import {
  compiler,
  type Container,
  DIGEST,
  KILLED,
  opened,
  REPLACED,
  sealed,
  SHELF,
} from './container.ts'

let host = (fetch: (req: Request) => Promise<Response>, running = false) => {
  let starts = 0, limits: number[] = [], monitored = 0
  let exit: unknown
  let events: string[] = []
  let container: Container = {
    get running() {
      return running
    },
    start({ enableInternet, env }) {
      equal(enableInternet, true)
      events.push(`start ${JSON.stringify(env ?? {})}`)
      starts++
      running = true
    },
    setInactivityTimeout: (ms) => Promise.resolve(void limits.push(ms)),
    interceptOutboundHttp: (host) => Promise.resolve(void events.push(host)),
    getTcpPort: (port) => {
      equal(port, 8080)
      return { fetch }
    },
    monitor: () => {
      monitored++
      if (running) {
        throw new Error('watching a running container holds it awake')
      }
      return exit == null ? Promise.resolve() : Promise.reject(exit)
    },
  }
  return {
    container,
    stop: (cause?: unknown) => {
      running = false
      exit = cause
    },
    seen: () => ({ starts, limits, monitored }),
    events,
  }
}

let job = (text = 'job') =>
  new Request('http://compiler/', { method: 'POST', body: text })

test('concurrent compiler jobs share startup and reuse a warm container', async () => {
  let probes = 0
  let machine = host(async (req) => {
    if (req.method == 'HEAD') {
      if (++probes == 1) throw new Error('port is starting')
      return new Response(null, { status: 405 })
    }
    return new Response(await req.text())
  })
  let now = 0
  let compile = compiler(machine.container, () => now, (ms) => {
    now += ms
    return Promise.resolve()
  })
  let [a, b] = await Promise.all([compile(job('a')), compile(job('b'))])
  let c = await compile(job('c'))
  equal(await Promise.all([a.text(), b.text(), c.text()]), ['a', 'b', 'c'])
  equal(machine.seen(), { starts: 1, limits: [120_000], monitored: 0 })
  equal(probes, 2)
  equal(a.headers.get('server-timing')?.includes('compiler_start'), true)
  equal(c.headers.get('server-timing')?.includes('compiler_start'), false)

  // A new object incarnation still finds and uses the warm container.
  let d = await compiler(machine.container)(job('d'))
  equal(await d.text(), 'd')
  equal(machine.seen(), {
    starts: 1,
    limits: [120_000, 120_000],
    monitored: 0,
  })
})

test('a warmed compiler starts its container once, and the job after it finds it up', async () => {
  let machine = host(async (req) =>
    req.method == 'HEAD' ? new Response(null) : new Response(await req.text())
  )
  let compile = compiler(machine.container)
  let [, answer] = await Promise.all([compile.warm(), compile(job('a'))])
  equal(await answer.text(), 'a')
  await compile.warm()
  equal(machine.seen().starts, 1)
})

test('warming asks again while the runtime has no instance, and a job is refused at once', async () => {
  let none =
    'There is no container instance that can be provided to this Durable Object, try again later'
  let refusals = 2
  let machine = host((req) => {
    if (req.method == 'HEAD' && refusals-- > 0) {
      machine.stop()
      return Promise.reject(new Error(none))
    }
    return Promise.resolve(new Response(null))
  })
  let now = 0
  let compile = compiler(machine.container, () => now, (ms) => {
    now += ms
    return Promise.resolve()
  })
  await compile.warm()
  equal(machine.seen().starts, 3)
  equal((await compile(job())).status, 200)

  machine.stop()
  refusals = Infinity
  let began = now
  let refused = await compile(job())
  equal([refused.status, await refused.text()], [REPLACED, none])
  equal(now - began < 1_000, true)

  // A shortage that lasts is still said.
  let said = await compile.warm().catch((e) => e.message)
  equal(said, none)
  equal(now - began >= 20_000, true)
})

test('the compiler distinguishes a stopped subprocess or container from a killed container', async () => {
  let machine = host((req) => {
    if (req.method == 'HEAD') return Promise.resolve(new Response(null))
    return req.text().then((mode) => {
      if (mode == 'refusal') {
        return new Response('esbuild subprocess stopped', { status: KILLED })
      }
      if (mode == 'killed') machine.stop({ exitCode: 137 })
      if (mode == 'replaced') machine.stop()
      throw new Error('connection lost')
    })
  })
  let compile = compiler(machine.container)
  let refusal = await compile(job('refusal'))
  equal([refusal.status, await refusal.text(), machine.seen().monitored], [
    REPLACED,
    'esbuild subprocess stopped',
    0,
  ])
  equal((await compile(job('connection'))).status, REPLACED)
  equal(machine.seen().monitored, 0)
  equal((await compile(job('replaced'))).status, REPLACED)
  equal((await compile(job('killed'))).status, KILLED)
  equal(machine.seen().monitored, 2)
})

test('a container is started with its shelf already intercepted, and every new object intercepts it again', async () => {
  let machine = host(() => Promise.resolve(new Response(null)))
  let shelf = { fetch: () => Promise.resolve(new Response(null)) }
  await compiler(machine.container, undefined, undefined, shelf)(job())
  await compiler(machine.container, undefined, undefined, shelf)(job())
  equal(machine.events, [
    SHELF,
    `start {"SHELF":"http://${SHELF}"}`,
    SHELF,
  ])
})

// An answer's body with `size` bytes at `from` moved to `to`, as bug 7d531594
// saw them arrive: the same length, still JSON.
let moved = async (answer: Response, from: number, to: number, size = 32) => {
  let text = await answer.text()
  let block = text.slice(from, from + size)
  let rest = text.slice(0, from) + text.slice(from + size)
  return new Response(rest.slice(0, to) + block + rest.slice(to), answer)
}

test('an answer opens to what was sealed, and to nothing once its bytes moved', async () => {
  let code = 'let source = typeof regex === "string" ? regex : regex.source\n'
  let body = JSON.stringify({ worker: { code: code.repeat(4) } })
  let text = (bytes: Uint8Array | null) =>
    bytes && new TextDecoder().decode(bytes)
  let seal = await sealed(Response.json(JSON.parse(body), { status: 201 }))
  equal(seal.status, 201)
  equal(seal.headers.get('content-type'), 'application/json')
  equal(await text(await opened(seal.clone())), body)
  let damaged = await moved(seal.clone(), 120, 40)
  equal(JSON.parse(await damaged.clone().text()) != null, true)
  equal(damaged.headers.get(DIGEST), seal.headers.get(DIGEST))
  equal(await opened(damaged), null)
  // A container older than seals answers unsealed, taken as it came.
  equal(await text(await opened(new Response(body))), body)
})
