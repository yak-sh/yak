// Signed serving uses the real Apps/MCP doors and directory Store. Only the
// transport's stall, independent copy RPC and remote worker are fixtures.
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { FILED } from '@yaks/api/headers'
import { sign } from '@yaks/identity/token'
import { SECRET } from '../../packages/identity/testing.ts'
import type { Clock } from '@yaks/fp'
import { clock, equal, ok, test, tick } from '@yaks/testing'
import { fetch as appFetch } from './apps.ts'
import * as dirPart from './directory.ts'
import {
  COPY,
  EPOCH,
  FENCE_WAIT,
  LOOK,
  MEND,
  MEND_PATH,
  type ServingCopyDoor,
  servingDirectory,
  signedDirectory,
  STALL,
} from '@yaks/directory/directory-copy'
import { GRANT } from '@yaks/platform/routes'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { Store } from './graph.ts'
import { fetch as mcpFetch } from './mcp.ts'
import * as site from './site.ts'
import type { Env } from './env.ts'
import { KERNEL } from '@yaks/store/meta'
import {
  PAUSED,
  ServingCopy,
  type ServingCopyState,
  ServingCopyUnavailable,
} from '@yaks/durable-object/serving-copy'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA_OWNS } from '../../packages/identity/testing.ts'
import { preparedPlatform } from './testing.ts'
import { type Wait, watching } from '@yaks/workerd/waits'

let flush = async () => {
  // A turn apart: gathered reads leave on the next task (directory-copy.ts
  // `turn`). A zero timer would wait out HTML's nested-timer floor each time.
  for (let turns = 0; turns < 3; turns++) {
    await new Promise((turned) => setImmediate(turned))
    for (let n = 0; n < 128; n++) await Promise.resolve()
  }
}
let observing = <T>(work: Promise<T>) => {
  let value: T | undefined, error: unknown, settled = false
  void work.then((v) => {
    value = v
    settled = true
  }, (e) => {
    error = e
    settled = true
  })
  return {
    pending: () => !settled,
    answer: () => {
      if (error) throw error
      ok(settled, 'directory deadline left the signed request pending')
      return value!
    },
  }
}
let independent = (time?: Clock) => {
  let saved: ServingCopyState | undefined
  let persistence = {
    read: () => saved,
    write: (next: ServingCopyState) => saved = next,
  }
  let core = new ServingCopy({ persistence, clock: time })
  let publications: [number, string, string][] = []
  let loseFinish = false
  let door: ServingCopyDoor = {
    begin: (committed, standing) =>
      Promise.resolve(core.begin(committed, standing)),
    revision: () => Promise.resolve(core.revision),
    settle: (n, committed) => Promise.resolve(core.settle(n, committed)),
    finish: (n) => {
      if (loseFinish) return Promise.reject(Error('finish RPC lost'))
      return Promise.resolve(core.finish(n))
    },
    get: (key) => Promise.resolve().then(() => core.get(key)),
    put: (n, key, body) => Promise.resolve(core.put(n, key, body)),
    read: (key) => {
      // Production's RPC translates an unavailable core into null.
      try {
        return Promise.resolve(core.read(key))
      } catch (e) {
        if (!(e instanceof ServingCopyUnavailable)) throw e
        return Promise.resolve(null)
      }
    },
    valid: (n) => Promise.resolve(core.valid(n)),
    publish: (n, key, body) => {
      publications.push([n, key, body])
      return Promise.resolve(core.publish(n, key, body))
    },
  }
  return {
    door,
    publications,
    core: () => core,
    fenced: () => !core.valid(core.revision),
    loseFinish: () => loseFinish = true,
    restart: () => core = new ServingCopy({ persistence }),
  }
}
let query = (key: string) =>
  new Request(`https://directory/query?q=${encodeURIComponent(key)}`)
let proof = async (name: string, run: () => Promise<() => void>) => {
  let verify = await run()
  test(`signed directory: ${name}`, verify)
}

await proof(
  'a direct answer stands at once and is copied behind it',
  async () => {
    let f = independent(), time = clock()
    let release!: () => void
    let publishing = new Promise<void>((r) => release = r)
    let publish = f.door.publish!
    f.door.publish = async (...args) => {
      await publishing
      return publish(...args)
    }
    let transport = signedDirectory(
      {
        fetch: () =>
          Promise.resolve(
            new Response('current', {
              headers: { [EPOCH]: String(f.core().revision) },
            }),
          ),
      },
      f.door,
      time,
    )
    let first = observing(transport.fetch(query('first')))
    await flush()
    let body = await first.answer().text()
    release()
    await flush()
    let stored = await f.door.read!('first')
    f.core().finish(f.core().begin())
    let next = await transport.fetch(query('second'))
    return () => {
      equal(body, 'current')
      equal(stored, { revision: 0, body: 'current' })
      equal(f.publications.length, 2)
      equal(next.status, 200)
    }
  },
)

await proof(
  'blob routing uses a current copy and goes to the directory while fenced',
  async () => {
    let f = independent(), time = clock(), reads = 0
    let transport = servingDirectory({
      fetch: () => {
        reads++
        return Promise.resolve(
          new Response('private', {
            headers: { [EPOCH]: String(f.core().revision) },
          }),
        )
      },
    }, { copy: f.door, time, copyFirst: true })
    f.core().publish(0, 'route', 'public')
    let answers = await Promise.all(
      Array.from(
        { length: 20 },
        () => transport.fetch(query('route')).then((r) => r.text()),
      ),
    )
    let warmReads = reads
    f.core().begin()
    let current = await (await transport.fetch(query('route'))).text()
    return () => {
      equal(answers, Array(20).fill('public'))
      equal(warmReads, 0)
      equal([current, reads], ['private', 1])
    }
  },
)

await proof(
  'stalled reads share one stall deadline and check current independent authority',
  async () => {
    let f = independent(), time = clock()
    f.core().publish(0, 'first', 'one')
    f.core().publish(0, 'second', 'two')
    let transport = signedDirectory(
      { fetch: () => new Promise(() => {}) },
      f.door,
      time,
    )
    let first = observing(transport.fetch(query('first')))
    await time.advance(STALL - 1)
    await flush()
    let waited = first.pending()
    await time.advance(1)
    await flush()
    let one = await first.answer().text()
    let next = observing(transport.fetch(query('second')))
    await time.advance(0)
    await flush()
    let two = await next.answer().text()
    // A request-local pin is not an authority lease: revocation fences it too.
    f.core().begin()
    let revoked = observing(transport.fetch(query('first')))
    await time.advance(0)
    await flush()
    return () => {
      ok(waited)
      equal([one, two], ['one', 'two'])
      ok(revoked.pending(), 'fenced authority must await the directory')
    }
  },
)

// The runtime stops running the directory, a write's fence up inside it: the
// copy answers from the revision before that fence once it has stood PAUSED.
await proof(
  'a directory paused under a fence is answered from before it',
  async () => {
    let time = clock(), f = independent(time)
    f.core().publish(0, 'page', 'before')
    f.core().begin()
    let transport = signedDirectory(
      { fetch: () => new Promise(() => {}) },
      f.door,
      time,
    )
    let answer = observing(transport.fetch(query('page')))
    // Asked at STALL and each LOOK after: the first ask past PAUSED answers.
    let waited = true
    for (let at = 0; at <= PAUSED; at += LOOK) {
      waited &&= answer.pending()
      await time.advance(LOOK)
      await flush()
    }
    let res = answer.answer()
    let body = await res.text()
    return () => {
      ok(waited, 'a fresh fence is waited on')
      equal([body, res.headers.get(EPOCH)], ['before', '0'])
    }
  },
)

// The runtime stops running the directory with the copy fenced and holding
// nothing current (2026-12-11 22:07 UTC, 148 s): a read that names nobody
// stands on the copy's kept row once the directory has said nothing for
// PAUSED, and says it is stale. A person's read keeps waiting.
for (let anonymous of [true, false]) {
  await proof(
    `a copy-first read ${
      anonymous ? 'naming nobody stands on the kept row' : 'of a person waits'
    } through a directory pause`,
    async () => {
      let time = clock(), f = independent(time), used = 0
      f.core().publish(0, 'route', 'public')
      // The directory has committed past the standing answers: the copy is
      // cold, and holds only its kept row.
      f.core().begin(1)
      let transport = servingDirectory(
        { fetch: () => new Promise(() => {}) },
        {
          copy: {
            ...f.door,
            kept: (key) => Promise.resolve(f.core().kept(key)),
          },
          time,
          copyFirst: true,
          public: anonymous,
          used: () => used++,
        },
      )
      let answer = observing(transport.fetch(query('route')))
      await time.advance(PAUSED - LOOK)
      await flush()
      let waited = answer.pending()
      for (let at = 0; at <= 2 * LOOK; at += LOOK) {
        await time.advance(LOOK)
        await flush()
      }
      let pending = answer.pending()
      let said = pending
        ? null
        : [await answer.answer().text(), answer.answer().headers.get(EPOCH)]
      return () => {
        ok(waited, 'a fresh pause is waited on')
        if (anonymous) {
          equal(said, ['public', '0'])
          equal([transport.stale, used], [true, 1])
        } else {
          ok(pending, "a person's read never stands on a kept row")
          equal([transport.stale, used], [undefined, 0])
        }
      }
    },
  )
}

await proof(
  'a fence between copy read and validity check refuses the old body',
  async () => {
    let f = independent(), time = clock()
    f.core().publish(0, 'page', 'private')
    let read = f.door.read!
    f.door.read = async (key) => {
      let value = await read(key)
      f.core().begin()
      return value
    }
    let transport = signedDirectory(
      { fetch: () => new Promise(() => {}) },
      f.door,
      time,
    )
    let answer = observing(transport.fetch(query('page')))
    await time.advance(STALL)
    await flush()
    return () => ok(answer.pending(), 'a fenced copy must not answer')
  },
)

await proof(
  'an answer stands while the copy is repaired through an older directory',
  async () => {
    let f = independent(), time = clock()
    f.core().begin()
    let mends: [string, string, string | null][] = []
    let transport = signedDirectory(
      {
        fetch: (req) => {
          let path = new URL(req.url).pathname
          mends.push([req.method, path, req.headers.get(MEND)])
          if (path == MEND_PATH) {
            return Promise.resolve(new Response(null, { status: 404 }))
          }
          return Promise.resolve(
            new Response('page', { headers: { [EPOCH]: '0' } }),
          )
        },
      },
      f.door,
      time,
    )
    let answer = observing(transport.fetch(query('page')))
    await flush()
    let said = [answer.answer().status, await answer.answer().text()]
    await flush()
    return () => {
      equal(said, [200, 'page'])
      equal(mends, [
        ['GET', '/query', null],
        ['POST', MEND_PATH, null],
        ['GET', '/query', '1'],
      ])
    }
  },
)

// A deploy moves the directory and the copy, and the runtime fails a call into
// either while it moves (T-127751).
let moving = () => Promise.reject(new Error('Network connection lost.'))

// The refusal says what the last look saw, so its report names the cause.
await proof('a directory not yet reconciled is refused at once', async () => {
  let f = independent(), time = clock(), asked = 0
  let fetch = () => {
    asked++
    return Promise.resolve(
      Response.json({ error: 'Unreconciled', message: 'put back' }, {
        status: 503,
        headers: { [FILED]: '1' },
      }),
    )
  }
  let answer = observing(
    signedDirectory({ fetch }, f.door, time).fetch(query('page')),
  )
  await flush()
  let out = answer.answer()
  return () => equal([out.status, out.headers.get(FILED), asked], [503, '1', 1])
})

for (
  let [what, fetch, why] of [
    [
      'a directory call that keeps throwing',
      moving,
      'the directory did not answer: Network connection lost.',
    ],
    ['a directory that keeps failing', () =>
      Promise.resolve(
        Response.json({ error: 'Error', message: 'internal error' }, {
          status: 500,
        }),
      ), 'the directory answered 500: internal error'],
  ] as const
) {
  await proof(`${what} is refused after the bounded wait`, async () => {
    let f = independent(), time = clock()
    let transport = signedDirectory({ fetch }, f.door, time)
    let answer = observing(transport.fetch(query('page')))
    for (let elapsed = 0; elapsed < FENCE_WAIT; elapsed += 250) {
      await time.advance(250)
      await flush()
    }
    let out = answer.answer()
    let said = [out.status, await out.text()]
    return () => equal(said, [503, `Serving authority unavailable: ${why}`])
  })
  // A request's deadline usually comes first: its report names the cause.
  await proof(`${what} is named by a request deadline before it`, async () => {
    let f = independent(), time = clock()
    let transport = signedDirectory({ fetch }, f.door, time)
    let stood: Wait[] = []
    let answer = observing(watching(
      (signal) => transport.fetch(new Request(query('page'), { signal })),
      2_000,
      (_, waits) => {
        stood = waits
        return new Response(null, { status: 504 })
      },
      time,
    ))
    for (let elapsed = 0; elapsed < 2_000; elapsed += 250) {
      await time.advance(250)
      await flush()
    }
    let status = answer.answer().status
    return () =>
      equal([status, stood.map((w) => [w.name, w.what])], [504, [[
        'directory_retry_wait',
        why,
      ]]])
  })
}

await proof(
  'a pending directory call cannot outlast the serving deadline',
  async () => {
    let f = independent(), time = clock()
    let transport = signedDirectory(
      { fetch: () => new Promise(() => {}) },
      f.door,
      time,
    )
    let answer = observing(transport.fetch(query('page')))
    await time.advance(FENCE_WAIT)
    let out = answer.answer()
    let said = [out.status, await out.text()]
    return () =>
      equal(said, [
        503,
        'Serving authority unavailable: the directory read is still pending',
      ])
  },
)

test('a caller leaving a signed read stops its fallback and late fill', async () => {
  let f = independent(), time = clock()
  let upstream = Promise.withResolvers<Response>()
  let reads = 0
  let read = f.door.read!
  f.door.read = (key) => (reads++, read(key))
  let caller = new AbortController()
  let reason = Error('caller left')
  let forwarded: AbortSignal | undefined
  let transport = signedDirectory(
    {
      fetch: (req) => {
        forwarded = req.signal
        return upstream.promise
      },
    },
    f.door,
    time,
  )
  let answer = transport.fetch(
    new Request(query('page'), {
      signal: caller.signal,
    }),
  ).catch((e) => e)
  caller.abort(reason)
  equal(await answer, reason)
  equal(forwarded?.reason, reason)
  upstream.resolve(new Response('late', { headers: { [EPOCH]: '0' } }))
  await time.advance(FENCE_WAIT)
  await flush()
  equal([reads, f.publications.length], [0, 0])
})

// Each look fails once the way a moving object fails it, then answers.
let blip = async (at: string) => {
  let f = independent(), time = clock(), tripped = false
  let trip = (here: string) => here == at && !tripped && (tripped = true)
  let { publish, valid } = f.door
  f.door.publish = (...a) => trip('publish') ? moving() : publish!(...a)
  f.door.valid = (n) => trip('valid') ? moving() : valid!(n)
  let transport = signedDirectory(
    {
      fetch: () => {
        if (trip('fetch')) return moving()
        if (trip('503')) {
          return Promise.resolve(new Response('moving', { status: 503 }))
        }
        if (trip('500')) {
          return Promise.resolve(
            Response.json({ error: 'Error', message: 'internal error' }, {
              status: 500,
            }),
          )
        }
        let epoch = trip('epoch') ? {} : { [EPOCH]: String(f.core().revision) }
        if (trip('body')) {
          let cut = new ReadableStream({
            pull: (c) =>
              c.error(
                Error(
                  'Durable Object reset because a newer deploy reached it: b',
                ),
              ),
          })
          return Promise.resolve(new Response(cut, { headers: epoch }))
        }
        return Promise.resolve(new Response('page', { headers: epoch }))
      },
    },
    f.door,
    time,
  )
  let answer = observing(transport.fetch(query('page')))
  await flush()
  await time.advance(10)
  await flush()
  if (answer.pending()) return 'pending'
  let out = answer.answer()
  return [out.status, await out.text()]
}

for (
  let [at, what] of [
    ['fetch', 'a directory call that throws'],
    ['503', 'a directory answering 503'],
    ['500', 'a directory failing with a 500'],
    ['epoch', 'a directory answer with no revision'],
    ['body', 'a directory answer a restart cuts off'],
    ['publish', 'a copy that cannot be filled'],
    ['valid', 'a copy that cannot say what is current'],
  ]
) {
  await proof(`${what} for a moment is waited out`, async () => {
    let answer = await blip(at)
    return () => equal(answer, [200, 'page'])
  })
}

await proof('a directory refusal is answered at once', async () => {
  let f = independent(), time = clock()
  let transport = signedDirectory(
    {
      fetch: () => Promise.resolve(new Response('no', { status: 404 })),
    },
    f.door,
    time,
  )
  let answer = observing(transport.fetch(query('page')))
  await flush()
  return () => equal(answer.answer().status, 404)
})

// Apps and MCP install signedDirectory themselves, on the kernel's clock
// (env.ts `CLOCK`). A stalled call is handed a clock of its own, leaving the
// directory binding raw (never double-wrapped).
let deadline = async (
  run: (time: Clock) => Promise<Response>,
  allowPending = false,
) => {
  let time = clock()
  let work = observing(run(time))
  await flush()
  let pending = work.pending()
  // Crypto and Store continuations can register sequential directory reads.
  // No sleep/polling: only explicitly scheduled virtual deadlines are run.
  for (let n = 0; n < 32 && work.pending(); n++) {
    await time.advance(STALL)
    await flush()
    // WebCrypto completes on the runtime's task queue, not a promise turn.
    await tick()
  }
  let unavailable = work.pending()
  if (allowPending && unavailable) {
    return {
      pending,
      unavailable,
      response: new Response('pending observation'),
    }
  }
  return { pending, unavailable, response: work.answer() }
}

let fixture = async (kind: 'grant' | 'member') => {
  let copy = independent()
  let names: string[] = []
  let p = preparedPlatform(SECRET, {
    SERVING_COPY: {
      idFromName: (name) => {
        names.push(name)
        return name
      },
      get: () => copy.door,
    },
  })
  let { dir, space, app } = await seeded(p.env, 'private')
  let person = 'b0000000-0000-4000-8000-0000000000bb'
  await dir.stamp({
    entities: [
      { entity: { eid: person }, person: {} },
      {
        entity: { eid: 'b0000000-0000-4000-8000-000000000001' },
        ...(kind == 'grant'
          ? { grant: { app: app.eid, person, access: 'viewer' as const } }
          : { member: { space: space.eid, person, role: 'viewer' as const } }),
      },
    ],
  }, ADA_OWNS)
  let cookie = `yak_session=${await sign({
    person,
    space: null,
    via: crypto.randomUUID(),
    exp: Math.floor(Date.now() / 1000) + 90 * 24 * 60 * 60,
  }, SECRET)}`
  let calls: string[] = []
  let bearers: string[] = []
  ;(p.env as { DISPATCH?: unknown }).DISPATCH = {
    get: () => ({
      fetch: (req: Request) => {
        let role = req.headers.get('x-yak-role') ?? 'none'
        calls.push(role)
        let bearer = req.headers.get(GRANT)
        if (bearer) bearers.push(bearer)
        return Promise.resolve(
          role == 'none'
            ? new Response('no', { status: 404 })
            : new Response(`private worker: ${role}`),
        )
      },
    }),
  }
  let stalled = false
  p.env.DIRECTORY = {
    fetch: (req) => stalled ? new Promise(() => {}) : dirPart.fetch(req, p.env),
  }
  // The kernel a call is made to, on a clock of its own when it has one.
  let on = (time?: Clock) => time ? { ...p.env, CLOCK: time } : p.env
  let page = (time?: Clock) =>
    appFetch(visit('/cookbook/', { headers: { cookie } }), on(time))
  let mcp = (time?: Clock) =>
    mcpFetch(
      new Request('https://yaks.app/mcp', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'graph_query',
            arguments: { q: '.doc', app: 'cookbook', space: 'ada' },
          },
        }),
      }),
      on(time),
    )
  // Seed actual private store data, using its ordinary trusted Store door.
  let appStore = p.env.STORE.get(p.env.STORE.idFromName(app.store!))
  let seededRow = await appStore.fetch(
    new Request('https://store/apply', {
      method: 'POST',
      headers: { 'x-store': app.store!, ...KERNEL },
      body: JSON.stringify([{
        entity: { eid: 'b0000000-0000-4000-8000-000000000002' },
        doc: { title: 'signed-only-secret' },
      }]),
    }),
  )
  ok(seededRow.ok, await seededRow.text())
  return {
    ...p,
    copy,
    names,
    page,
    mcp,
    calls,
    bearers,
    bearer: (token: string, time?: Clock) =>
      appFetch(
        visit('/cookbook/api/query?q=.doc', { headers: { [GRANT]: token } }),
        on(time),
      ),
    dir,
    space,
    app,
    stall: (yes = true) => stalled = yes,
    revoke: () =>
      dir.stamp({
        entities: [{
          entity: { eid: 'b0000000-0000-4000-8000-000000000001' },
          $delete: true,
        }],
      }, ADA_OWNS),
    restart: async () => {
      await p.settled()
      copy.restart()
      // Real directory Store restarted against the same durable SQLite state.
      let store = new Store(p.states.get(PLATFORM_OBJECT)!, p.env)
      let original = p.env.STORE
      p.env.STORE = {
        idFromName: (name) => original.idFromName(name),
        get: (id) =>
          String(id) == PLATFORM_STORE
            ? { fetch: (req) => store.fetch(req) }
            : original.get(id),
      }
    },
  }
}

for (let kind of ['grant', 'member'] as const) {
  await proof(
    `${kind} private worker and MCP survive stalls, not revocation or restart`,
    async () => {
      let f = await fixture(kind)
      let first = await f.page(), firstBody = await first.text()
      await (await f.mcp()).body?.cancel()
      // scheduleUse may write a directory activity row; finish it before warming
      // the two serving paths at their final revision.
      await f.settled()
      await (await f.page()).body?.cancel()
      let rpc = await f.mcp(), rpcBody = await rpc.text()
      await f.settled()
      f.stall()
      let page = await deadline(f.page), pageBody = await page.response.text()
      let mcp = await deadline(f.mcp), mcpBody = await mcp.response.text()
      f.stall(false)
      await f.revoke()
      await f.restart()
      f.stall()
      let before = f.calls.length
      let revokedPage = await deadline(f.page, true)
      let revokedPageBody = await revokedPage.response.text()
      let revokedMcp = await deadline(f.mcp, true)
      let revokedMcpBody = await revokedMcp.response.text()
      let dispatched = f.calls.slice(before)
      // Recover current declarations after restart, then stall again. Removed
      // permissions must not return merely because the new revision is available.
      f.stall(false)
      let currentPage = await f.page(), currentBody = await currentPage.text()
      let currentMcp = await f.mcp(), currentRpc = await currentMcp.text()
      await f.settled()
      f.stall()
      let again = await deadline(f.page),
        againBody = await again.response.text()
      let againMcp = await deadline(f.mcp),
        againRpc = await againMcp.response.text()
      await f[Symbol.asyncDispose]()
      return () => {
        equal(first.status, 200)
        ok(firstBody.includes('private worker: '))
        ok(!firstBody.includes('none'))
        ok(rpcBody.includes('signed-only-secret'), rpcBody)
        ok(page.pending)
        equal([page.response.status, pageBody], [200, firstBody])
        ok(mcpBody.includes('signed-only-secret'), mcpBody)
        ok(revokedPage.unavailable, 'fenced private page must await authority')
        ok(revokedMcp.unavailable, 'fenced MCP must await authority')
        ok(!revokedPageBody.includes('private worker:'))
        ok(!revokedMcpBody.includes('signed-only-secret'))
        equal(dispatched, [])
        ok(!currentBody.includes('private worker: viewer'))
        ok(!currentBody.includes('private worker: member'))
        ok(!currentRpc.includes('signed-only-secret'))
        ok(!againBody.includes('private worker: viewer'))
        ok(!againBody.includes('private worker: member'))
        ok(!againRpc.includes('signed-only-secret'))
        ok(f.names.length > 0)
        ok(
          f.names.every((name) => name == COPY),
          'signed/public authority diverged',
        )
      }
    },
  )
}

await proof(
  'a lost finish and a restart never resurrect an old grant',
  async () => {
    let f = await fixture('grant')
    await (await f.page()).body?.cancel()
    let before = f.copy.publications.slice()
    f.copy.loseFinish()
    let lost = ''
    try {
      await f.revoke()
    } catch (e) {
      lost = String(e)
    }
    await f.restart()
    let blocked = f.copy.fenced()
    let answer = await f.page(), body = await answer.text()
    let recovered = !f.copy.fenced()
    let late = await Promise.all(
      before.map(([n, key, data]) => f.copy.door.publish!(n, key, data)),
    )
    f.stall()
    let stalled = await deadline(f.page),
      stalledBody = await stalled.response.text()
    await f[Symbol.asyncDispose]()
    return () => {
      // The write is answered once it commits; its finish runs apart.
      equal(lost, '')
      // A restarted copy stands fenced until a committed read mends it.
      ok(blocked)
      ok(recovered)
      ok(before.length > 0)
      ok(late.every((accepted) => !accepted))
      ok(!body.includes('private worker: viewer'))
      ok(!stalledBody.includes('private worker: viewer'))
    }
  },
)

for (let kind of ['grant', 'member'] as const) {
  await proof(
    `${kind} old worker bearer cannot restore revoked standing`,
    async () => {
      let f = await fixture(kind)
      await (await f.page()).body?.cancel()
      await f.settled()
      // The first page records activity under a new directory revision.
      // Capture a grant issued after that write, not the already fenced one.
      await (await f.page()).body?.cancel()
      await f.settled()
      let bearer = f.bearers.at(-1)!
      ok(bearer, 'worker was not handed its real signed visitor grant')
      let warm = await f.bearer(bearer), warmBody = await warm.text()
      await f.revoke()
      await f.restart()
      f.stall()
      let blocked = await deadline((time) => f.bearer(bearer, time), true)
      let blockedBody = await blocked.response.text()
      f.stall(false)
      let current = await f.bearer(bearer), currentBody = await current.text()
      await f.settled()
      f.stall()
      let again = await deadline((time) => f.bearer(bearer, time)),
        againBody = await again.response.text()
      await f[Symbol.asyncDispose]()
      return () => {
        equal(warm.status, 200)
        ok(warmBody.includes('signed-only-secret'), warmBody)
        ok(!blockedBody.includes('signed-only-secret'))
        ok(!currentBody.includes('signed-only-secret'), currentBody)
        ok(!againBody.includes('signed-only-secret'), againBody)
      }
    },
  )
}

for (let mode of ['Site', 'gateway', 'failed Site'] as const) {
  let behavior =
    `a guest can read app identity during a directory pause through ${mode}`
  let verify = await (async () => {
    let time = clock(), f = independent(time)
    await using p = preparedPlatform(SECRET, {
      SERVING_COPY: {
        idFromName: (name) => name,
        get: () => f.door,
      },
    })
    let { app } = await seeded(p.env)
    await p.settled()
    let paused = false, directoryReads = 0, appReads = 0
    let stalled = Promise.withResolvers<void>()
    let env: Env = {
      ...p.env,
      CLOCK: time,
      DIRECTORY: {
        fetch: (req) => {
          directoryReads++
          if (!paused) return dirPart.fetch(req, p.env)
          stalled.resolve()
          return new Promise(() => {})
        },
      },
      STORE: {
        ...p.env.STORE,
        get: (id) => {
          if (String(id) == app.store) appReads++
          return p.env.STORE.get(id)
        },
      },
    }
    let siteAnswers: number[] = []
    if (mode != 'gateway') {
      env.SITE = {
        fetch: async (req) => {
          let answer = mode == 'failed Site' && paused
            ? new Response(null, { status: 500 })
            : await site.fetch(req, env)
          siteAnswers.push(answer.status)
          return answer
        },
      }
    }
    let ask = () => appFetch(visit('/cookbook/api/me'), env)
    let first = await ask()
    let fresh = await first.json()
    await flush()
    await p.settled()
    if (mode != 'gateway') equal(siteAnswers, [200])
    ok(f.publications.length)

    f.core().begin()
    paused = true
    // Give the gateway a fresh process's in-memory routes. Only the durable
    // copy's rows from the first request survive.
    env.STORE = { ...env.STORE }
    let before = directoryReads, start = time.now()
    let work = ask()
    // Start advancing only when the request reaches the stall. Request setup
    // can include WebCrypto, which need not finish in a fixed number of turns.
    await Promise.race([stalled.promise, work])
    await time.advance(PAUSED + LOOK)
    let answer = await work
    let same = await answer.json()
    let elapsed = time.now() - start
    return () => {
      equal(first.status, 200)
      ok(directoryReads > before, 'the current directory never paused')
      if (mode == 'failed Site') equal(siteAnswers, [200, 500])
      equal(answer.status, 200)
      ok(elapsed < 10_000)
      equal(appReads, 0)
      equal(fresh.person, null)
      equal(same.person, fresh.person)
      equal(same.reads, true)
      equal(same.writes, false)
      equal(same.signIn, fresh.signIn)
    }
  })()
  test(behavior, verify)
}
