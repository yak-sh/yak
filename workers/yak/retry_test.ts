// Retry the public callers, not just the helper: stubs consume POST bodies
// before failing, and each new stub permits only one call.
import { operatorReading } from '@yaks/operator/operator-reading'
import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects, assertStrictEquals } from '@std/assert'
import { calledRow } from '@yaks/operator/operator-calling'
import { CallError } from '@yaks/tools/errors'
import { operatorInspect } from '@yaks/operator/operator-inspect'
import {
  storeCall,
  storeInspect,
  storeReading,
  storeSend,
  wiped,
} from './build-door.ts'
import type { Space } from '@yaks/platform/directory-types'
import { space as spaceOf } from '../../packages/directory/testing.ts'
import type { Namespace } from '@yaks/durable-object/door'
import type { Env } from './env.ts'
import { platform, sandboxes } from './testing.ts'
import { destroyed, workbench } from './sandbox.ts'
import {
  type Box,
  cloudflareProvider,
  named,
  type Sandboxes,
  STATUS_SILENT,
} from '@yaks/sandbox/cloudflare'
import { backoff, evicted, retried } from '@yaks/durable-object'
import { listen, rostered, said, told } from '@yaks/connector/person-wire'
import { fetchOf } from '@yaks/store/door'
import { namespace } from '../../packages/durable-object/testing.ts'

let space: Space = spaceOf({
  eid: 'space-eid',
  slug: 'ada',
  store: 'ada',
  title: 'Ada',
  tier: null,
})
let who = { person: 'person-eid', role: 'owner' as const }
let flagged = () => Object.assign(new Error('reset'), { retryable: true })
let failures = [
  flagged,
  () => new Error('Durable Object instance is no longer active'),
  () => new Error('Durable Object reset because its code was updated'),
  () => new Error('Durable Object reset because a newer deploy reached it: b'),
]
// Each failure once and up to every pause running, then an unrelated error
// that must not retry. A call fails when every send it made failed.
let runs = (failure: () => Error) => [
  ...backoff.pauses.map((_, n) => Array.from({ length: n + 1 }, failure)),
  [failure(), ...backoff.pauses.map(failure)],
  [new Error('bad')],
]
let sends = (errors: Error[]) =>
  errors[0].message == 'bad'
    ? 1
    : Math.min(errors.length + 1, backoff.pauses.length + 1)
// The pauses between sends are recorded here, never slept.
let paused: number[] = []
let pause = (ms: number) => Promise.resolve(void paused.push(ms))
// The env's clock, which a caller's resend waits out its pause on, and a call
// run with it moved on until the call settles.
let time = clock()
let settled = async <T>(call: Promise<T>) => {
  let done = false
  call.then(() => done = true, () => done = true)
  while (!done) await time.advance(backoff.pauses[0])
  return call
}
let fails = (errors: Error[]) => sends(errors) == errors.length
let callers: Array<{
  path: string
  binding: 'BUILDER' | 'WIRE'
  body: string
  headers: Record<string, string>
  run: (env: Env) => Promise<unknown>
}> = [
  {
    path: 'http://builder/wipe',
    binding: 'BUILDER',
    body: '',
    headers: { 'x-yak-kernel': '1' },
    run: (env) => wiped(env, space.eid),
  },
  {
    path: 'http://wire/open',
    binding: 'WIRE',
    body: '',
    headers: { 'mcp-session-id': 'session', 'last-event-id': '42' },
    run: (env) =>
      listen(
        env,
        who.person,
        new Request('https://yaks.app/mcp', {
          headers: { 'mcp-session-id': 'session', 'last-event-id': '42' },
        }),
      ),
  },
  {
    path: 'http://wire/roster',
    binding: 'WIRE',
    body: JSON.stringify({
      session: 'session',
      version: 'v1',
      names: ['tool'],
    }),
    headers: {},
    run: async (env) =>
      assertEquals(
        (await rostered(env, who.person, {
          session: 'session',
          version: 'v1',
          names: ['tool'],
        })).line,
        'changed',
      ),
  },
  {
    path: 'http://wire/said',
    binding: 'WIRE',
    body: JSON.stringify({ session: 'session', version: 'v1', names: [] }),
    headers: {},
    run: (env) =>
      said(env, who.person, { session: 'session', version: 'v1', names: [] }),
  },
  {
    path: 'http://wire/tell',
    binding: 'WIRE',
    body: JSON.stringify({ method: 'news', params: { text: 'café' } }),
    headers: {},
    run: (env) => told(env, who.person, 'news', { text: 'café' }),
  },
]

// Which failures are retried, and how often, is `retried`'s. Each caller below
// is sent one eviction, for what it makes of the sends: a fresh stub and a
// request built again each time.
// A call through `retried` failing with `errors` in turn: what it answers,
// how many sends it made, and the pauses between them.
let retrying = async (errors: Error[]) => {
  let sent = 0
  paused.length = 0
  let call = () =>
    retried(
      () => {
        let error = errors[sent++]
        if (error) throw error
        return 'ok'
      },
      true,
      evicted,
      pause,
    )
  if (fails(errors)) {
    assertEquals(await assertRejects(call), errors.at(-1))
  } else assertEquals(await call(), 'ok')
  assertEquals(sent, sends(errors))
  assertEquals(paused, backoff.pauses.slice(0, sent - 1))
}

// Every eviction is one `retried` sends again; the pauses, which take no
// account of which it was, are spent through one of them.
test('retried: every eviction is sent again after a pause, once per pause', async () => {
  for (let failure of failures) await retrying([failure()])
  for (let errors of runs(flagged)) await retrying(errors)
})

let deployed = () =>
  Object.assign(
    new Error('Durable Object reset because a newer deploy reached it: b'),
    { durableObjectReset: true, remote: true },
  )
let interrupted = (error: Error = deployed()) =>
  new Response(
    new ReadableStream({
      start(out) {
        out.enqueue(new TextEncoder().encode('{"partial":'))
        out.error(error)
      },
    }),
  )

test('the Operator conversation survives a remote reset and a cut-off reply', async () => {
  let lost = Object.assign(new Error('Network connection lost.'), {
    remote: true,
    retryable: true,
  })
  let ns = namespace([
    lost,
    interrupted(lost),
    Response.json([{
      entity: { eid: 'row' },
      operatorReading: { root: 'chat' },
    }]),
  ])
  let { env } = platform('test', { CLOCK: time, BUILDER: ns })
  let args = { open: 'chat', updates: true }
  let answer = await settled(storeReading(env, space, who, args))
  assertEquals(answer?.root, 'chat')
  let q = operatorReading({ ...args, space: space.eid, page: true })
  assertEquals(ns.sent.map((s) => s.body), Array(3).fill(JSON.stringify({ q })))
  assertEquals(ns.gets.length, 3)
})

let opaque = () => new Error('internal error; reference = moving')

test('the Operator work listing retries opaque failures on a fresh stub', async () => {
  let ns = namespace([
    opaque(),
    Response.json({ message: opaque().message }, { status: 500 }),
    new Response(opaque().message, { status: 502 }),
    interrupted(opaque()),
    Response.json([{
      entity: { eid: 'row' },
      operatorInspect: { work: [{ open: 'chat' }] },
    }]),
  ])
  let { env } = platform('test', { CLOCK: time, BUILDER: ns })
  let args = { q: operatorInspect({ space: space.eid, read: 'work' }) }
  let admin = { ...who, administrative: true }
  assertEquals(
    (await settled(storeInspect(env, space, admin, { read: 'work' })))
      .map((w) => w.open),
    ['chat'],
  )
  assertEquals(ns.gets.length, 5)
  assertEquals(ns.sent.map((s) => s.body), Array(5).fill(JSON.stringify(args)))
  assertEquals(
    ns.sent.map((s) => s.headers.get('x-yak-administrative')),
    Array(5).fill('1'),
  )
})

test('the Operator work listing propagates a persistent internal failure', async () => {
  let errors = Array.from({ length: backoff.pauses.length + 1 }, opaque)
  let last = errors.at(-1)
  let ns = namespace(errors)
  let { env } = platform('test', { CLOCK: time, BUILDER: ns })
  assertStrictEquals(
    await assertRejects(() =>
      settled(storeInspect(env, space, who, { read: 'work' }))
    ),
    last,
  )
  assertEquals(ns.gets.length, backoff.pauses.length + 1)
})

test('Operator chat intake is not resent on an opaque internal error, even with an ID', async () => {
  let ns = namespace([opaque(), Response.json({ request: 'another' })])
  let { env } = platform('test', { CLOCK: time, BUILDER: ns })
  await assertRejects(
    () =>
      settled(storeSend(env, space, who, {
        id: 'chat',
        request: { channel: 'chat' },
        say: 'hello',
      })),
    Error,
    opaque().message,
  )
  assertEquals(ns.sent.length, 1)
})

test('words to the Operator cut off by a reset are sent again as the same call', async () => {
  for (let to of ['operator_chat', 'conversation_start', 'conversation_send']) {
    let ns = namespace([
      deployed(),
      interrupted(),
      Response.json([calledRow('c', { text: 'Done' })]),
    ])
    let { env } = platform('test', { CLOCK: time, BUILDER: ns })
    assertEquals(
      await settled(storeCall(env, space, who, to, { say: 'hello' })),
      { text: 'Done' },
    )
    assertEquals(ns.sent.length, 3)
    assertEquals(new Set(ns.sent.map((s) => s.body)).size, 1)
  }
})

test('a tool that would act twice is sent once, even after a remote reset', async () => {
  let ns = namespace([deployed(), Response.json({ request: 'another' })])
  let { env } = platform('test', { CLOCK: time, BUILDER: ns })
  await assertRejects(
    () =>
      settled(
        storeCall(env, space, who, 'task_new', { title: 'Tea' }),
      ),
    Error,
    'newer deploy',
  )
  assertEquals(ns.sent.length, 1)
})

// An Operator on the code before a deploy refuses what the deploy added.
let refusing = (message: string, status = 400) => () =>
  Response.json({ error: 'Refused', message }, { status })
let unknownChat = refusing(
  'Invalid tool arguments: chat: not one of from, task, title',
)
let spawned = (answers: Response[], args: Record<string, unknown>) => {
  let ns = namespace(answers)
  let { env } = platform('test', { CLOCK: time, BUILDER: ns })
  return {
    ns,
    call: settled(storeCall(env, space, who, 'session_spawn', args)),
  }
}

test('a call an Operator on older code refuses is sent again until newer code takes it', async () => {
  for (
    let old of [
      unknownChat,
      refusing('no Operator work tool session_spawn', 404),
    ]
  ) {
    let { ns, call } = spawned(
      [old(), old(), Response.json([calledRow('c', { session: 's' })])],
      { task: 'T-1', chat: 'T-2' },
    )
    assertEquals(await call, { session: 's' })
    assertEquals(ns.sent.length, 3)
  }
})

test('an Operator that stays on older code is answered as something to try again', async () => {
  let { ns, call } = spawned(
    [unknownChat(), ...backoff.pauses.map(unknownChat)],
    { task: 'T-1', chat: 'T-2' },
  )
  let e = await assertRejects(() => call, CallError, 'again in a few minutes')
  assertEquals(e.code, 'unavailable')
  assertEquals(ns.sent.length, backoff.pauses.length + 1)
})

test("a caller's own mistake in an Operator call is refused at once", async () => {
  for (
    let [args, no] of [
      [{ task: 'T-1', chta: 'T-2' }, unknownChat],
      [{ task: 'T-1' }, refusing('That task is missing.', 404)],
    ] as const
  ) {
    let { ns, call } = spawned([no(), no()], args)
    await assertRejects(() => call, Error, (await no().json()).message)
    assertEquals(ns.sent.length, 1)
  }
})

test('a POST without replay permission hands its interrupted answer on once', async () => {
  let ns = namespace([interrupted(), Response.json({ kept: true })])
  let fetch = fetchOf(ns, space.eid, pause)
  let answer = await fetch(() =>
    new Request('http://builder/say', { method: 'POST', body: 'say once' })
  )
  await assertRejects(() => answer.text(), Error, 'newer deploy')
  assertEquals(ns.sent.length, 1)
})

test('a write without replay permission is never sent again', async () => {
  for (
    let failure of [
      deployed(),
      new Error('Durable Object reset because its code was updated'),
    ]
  ) {
    let ns = namespace([failure, Response.json({ kept: true })])
    let sent = fetchOf(ns, space.eid, pause)(
      () => new Request('http://builder/graph', { method: 'POST', body: 'w' }),
      { replayable: false },
    )
    await assertRejects(() => sent, Error, failure.message)
    assertEquals(ns.sent.length, 1)
  }
})

test('an object event stream remains live rather than waiting for its whole body', async () => {
  let response = new Response(new ReadableStream({}), {
    headers: { 'content-type': 'text/event-stream' },
  })
  let ns = namespace([response])
  let answer = await fetchOf(ns, space.eid, pause)(() =>
    new Request('http://wire/open')
  )
  assertEquals(answer, response)
  await answer.body?.cancel()
})

for (let caller of callers) {
  // The env is taken once; each run swaps the namespace behind it.
  let current: Namespace
  let { env } = platform('test', {
    CLOCK: time,
    [caller.binding]: {
      idFromName: (name: string) => current.idFromName(name),
      get: (id: unknown) => current.get(id as never),
    },
  })
  test(caller.path + ': a fresh stub and request each send', async () => {
    let errors = [flagged()]
    let seen: Request[] = []
    let gets = 0
    current = {
      idFromName: (name) => {
        assertEquals(name, caller.binding == 'BUILDER' ? space.eid : who.person)
        return name
      },
      get: () => {
        gets++
        let calls = 0
        return {
          fetch: async (req) => {
            assertEquals(++calls, 1, 'never reuse a failed stub')
            seen.push(req)
            assertEquals(req.url, caller.path)
            assertEquals(await req.text(), caller.body)
            for (let [key, value] of Object.entries(caller.headers)) {
              assertEquals(req.headers.get(key), value)
            }
            let error = errors[seen.length - 1]
            if (error) throw error
            return Response.json({ frames: [], line: 'changed' })
          },
        }
      },
    }
    await settled(caller.run(env))
    assertEquals(gets, 2)
    assertEquals(new Set(seen).size, 2)
  })
}

let methods: Array<{ method: keyof Box; args: unknown[]; result: unknown }> = [
  {
    method: 'exec',
    args: ['pwd', { cwd: '/workspace', env: {} }],
    result: { stdout: '/app', stderr: '', exitCode: 0 },
  },
  {
    method: 'writeFile',
    args: ['/workspace/a', 'café', undefined],
    result: 'written',
  },
  {
    method: 'readFile',
    args: ['/app/a', undefined],
    result: { content: 'café' },
  },
  { method: 'destroy', args: [], result: 'destroyed' },
]

for (let { method, args, result } of methods) {
  test(
    'sandbox ' + method + ': fresh stub, intact arguments, bounded retry',
    async () => {
      {
        for (let errors of runs(flagged)) {
          let gets = 0
          let calls = 0
          let ns: Sandboxes = {
            idFromName: (name) => {
              assertEquals(name, named(space.eid, who.person!))
              return name
            },
            get: () => {
              gets++
              let used = false
              return {
                [method]: (...received: unknown[]) => {
                  assertEquals(used, false)
                  used = true
                  assertEquals(received, args)
                  let error = errors[calls++]
                  // Exercise synchronous RPC failures as well as rejections.
                  if (error) throw error
                  return Promise.resolve(result)
                },
              } as unknown as Box
            },
          }
          let provider = cloudflareProvider(ns, {
            ephemeral: true,
            trash: async (_ref, box) => {
              await box.destroy()
            },
            retry: (send) => retried(send, true, evicted, pause),
          })
          let ref = { id: named(space.eid, who.person!) }
          let { workspace: machine } = await provider.connect(ref)
          assertEquals(gets, 0, 'take the stub per invocation, not per box')
          let call = () =>
            method == 'exec'
              ? provider.exec(ref, 'pwd')
              : method == 'writeFile'
              ? machine.write('a', 'café')
              : method == 'readFile'
              ? machine.read('/app/a')
              : method == 'destroy'
              ? provider.dispose(ref)
              : provider.request!(ref)
          if (fails(errors)) {
            assertEquals(await assertRejects(call), errors.at(-1))
          } else {
            let answer = await call()
            if (method == 'exec') assertEquals(answer, result)
            if (method == 'readFile') assertEquals(answer, 'café')
          }
          assertEquals(gets, sends(errors))
          assertEquals(calls, gets)
        }
      }
    },
  )
}

test('sandbox cleanup and initial sleep also retry evictions', async () => {
  let sleep = 0
  let destroy = 0
  let box = sandboxes()
  let ns: Sandboxes = {
    idFromName: (name) => name,
    get: () => ({
      ...box.WORKBENCH.get(space.eid),
      setSleepAfter: () =>
        ++sleep == 1 ? Promise.reject(flagged()) : Promise.resolve(),
      destroy: () =>
        ++destroy == 1 ? Promise.reject(flagged()) : Promise.resolve(),
    }),
  }
  await settled(workbench(
    { WORKBENCH: ns, CLOCK: time },
    space,
    who.person,
    { since: null },
  ))
  assertEquals(
    await settled(
      destroyed({ WORKBENCH: ns, CLOCK: time }, space, who.person!),
    ),
    true,
  )
  assertEquals(sleep, 2)
  assertEquals(destroy, 2)
})

test('a command outlives status reads its busy container did not answer', async () => {
  let reads = 0
  let box = sandboxes()
  let ns: Sandboxes = {
    idFromName: (name) => name,
    get: (id) => {
      let one = box.WORKBENCH.get(id)
      return {
        ...one,
        getProcess: (process: string) =>
          ++reads < 4
            ? Promise.reject(new Error(STATUS_SILENT))
            : one.getProcess(process),
      }
    },
  }
  let { workspace } = await settled(workbench(
    { WORKBENCH: ns, CLOCK: time },
    space,
    who.person,
    { since: null },
  ))
  let id = await settled(workspace.start('make'))
  assertEquals((await settled(workspace.look(id)))?.exit, { code: 0 })
  assertEquals(reads, 4)
  assertEquals(box.ran.filter((cmd) => cmd == 'make').length, 1)
})

// A Builder POST that wrote a letter and then rethrew what an overloaded
// directory said ran: words alone, or the flag on the object's own error
// (`remote`), say nothing of whether it ran, so it is sent once. Only the
// runtime's own refusal, on an error the object did not throw, is sent again.
test('a POST the object ran and failed with an inner overload is sent once', async () => {
  let words = 'Durable Object is overloaded. Requests queued for too long.'
  let post = () =>
    new Request('http://builder/operator/inbound', {
      method: 'POST',
      body: 'letter',
    })
  for (
    let inner of [
      new Error(words),
      Object.assign(new Error(words), { overloaded: true, remote: true }),
      Object.assign(new Error('Network connection lost.'), { remote: true }),
    ]
  ) {
    let ns = namespace([inner, Response.json({ again: true })])
    await assertRejects(() => fetchOf(ns, space.eid, pause)(post), Error)
    assertEquals(ns.sent.length, 1)
  }
  for (
    let dropped of [
      Object.assign(new Error(words), { overloaded: true }),
      Object.assign(new Error('reset'), { retryable: true }),
    ]
  ) {
    let ns = namespace([dropped, Response.json({ kept: true })])
    let answer = await fetchOf(ns, space.eid, pause)(post)
    assertEquals([await answer.json(), ns.sent.length], [{ kept: true }, 2])
  }
})
