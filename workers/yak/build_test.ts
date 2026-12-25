/// <reference lib="deno.ns" />
// A space's Operator's object (build.ts), on the stand-in: its doors, its
// wake and its wipe, and the old builder door that forwards a line into the
// person's conversation.
import { PLATFORM_OBJECT } from './machine.ts'
import { operatorCalling } from '@yaks/operator/operator-calling'
import { outdated } from '@yaks/operator/operator-outdated'
import { operatorHistory } from '@yaks/operator/operator-history'
import { operatorSettle } from '@yaks/operator/operator-open'
import { operatorRemove } from '@yaks/operator/operator-removing'
import { requestAsk } from '@yaks/selling/support-contract'
import { updatesFound, updatesRead } from '@yaks/dashboard/updates-read'
import { operatorInspect } from '@yaks/operator/operator-inspect'
import { confirmedOf, contactConfirm } from '@yaks/operator/operator-consent'
import {
  operatorReading,
  type Reading,
  readingOf,
} from '@yaks/operator/operator-reading'
import { foundOf, operatorSearch } from '@yaks/operator/operator-search'
import { operatorJoin } from '@yaks/operator/operator-join'
import { operatorSend } from '@yaks/operator/operator-send'
import { personSaid } from '@yaks/connector/person-said'
import { taskItem } from '@yaks/task/rows'
import {
  addedOf,
  detailOf,
  operatorTasks,
  taskAdd,
  tasksOf,
} from '@yaks/operator/operator-tasks-page'
import { asked } from '../../packages/durable-object/testing.ts'
import { Pair } from '../../packages/workerd/testing.ts'
import { running } from '@yaks/durable-object/object'
import { col, select, table } from '@yaks/sql'
import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import * as apps from './apps.ts'
import { Builder } from './build.ts'
import {
  builderOf,
  type Held,
  KEPT,
  NOBODY,
  OWED,
  seated,
  storeApply,
  storeCall,
  storeHistory,
  storeJoin,
  storeOpen,
  storeQuery,
  storeReading,
  storeRemove,
  storeSaid,
  storeSend,
  storeSettle,
  storeSkillCopy,
  storeSupport,
  woken,
} from './build-door.ts'
import { WAKE, WARM } from '@yaks/store/door'
import { RETRY } from '@yaks/durable-object/alarm'
import { driver } from '@yaks/durable-object/sql'
import { tables } from '@yaks/sqlite/physical'
import { directory } from './directory.ts'
import * as dirPart from './directory.ts'
import { EPOCH, STALL } from '@yaks/directory/directory-copy'
import type { Env } from './env.ts'
import {
  ai,
  heldConnection,
  heldEid,
  modelPage,
  platform,
  preparedPlatform,
  state,
  type Turn,
  vaulted,
} from './testing.ts'
import { rootOf } from '@yaks/operator/operator-root'
import { clock, test, until } from '@yaks/testing'
import { servingCopy } from './serving-probe.ts'
import { line } from '@yaks/query'
import { opened, seal } from '@yaks/platform/seal'
import { sign } from '@yaks/identity/token'
import { calling, streamDoor, type Ticket } from './operator-calls.ts'
import type { Bundle } from '@yaks/graph'
import { manage } from './manage.ts'
import { operatorStore } from './operator-store.ts'
import { letterRows } from './operator-channels.ts'
import { GRAPH } from './operator-graph.ts'
import { endpoints } from './endpoints.ts'
import { redone, within } from '@yaks/workerd/defects'
import { restarting } from '@yaks/directory/running'
import { operatorRecovery } from './build-door.ts'
import { draftEid } from '@yaks/draft'
import { chatPath } from '@yaks/platform/routes'
import { trashSpace } from './erase.ts'
import { discord } from '@yaks/discord'
import { roomEid, type Said } from '@yaks/chat'
import { PASS } from '@yaks/session/turn'
import { arrived, guestId } from './chat.ts'
import { install, registration, seeds } from '@yaks/connections'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { roomCall } from './chat-voice.ts'
import { operating } from './operator-lent.ts'
import { setupOf } from './speech.ts'
import modelWorker, { Room as ModelRoom } from './model/index.ts'
import { spaceDoor } from './relay-door.ts'
import { roomsOf } from './staff-probe.ts'
import { hosting } from './directory-rows-probe.ts'
import { d1 } from '../../packages/d1/testing.ts'
import type { D1Like } from '@yaks/d1'

let SECRET = 'a probe secret'
let ADA = 'a0000000-0000-4000-8000-0000000000ad'

// A signed-in person, as the browser carries them — what the form POST below
// arrives with, since the door with no script reads the cookie like every
// other page (serving_test.ts says it the same way).
let as = async (person: string) =>
  `yak_session=${await sign(
    { person, space: null, exp: Date.now() + 60_000 },
    SECRET,
  )}`

let dirOf = (env: Env) =>
  directory({ fetch: (r: Request) => dirPart.fetch(r, env) })

// A space with Ada in it, and her Operator's object, which the kernel reaches
// as the space's BUILDER.
let seeded = async (
  script: Turn[] = [],
  vars: Partial<Env> = {},
  host = preparedPlatform,
) => {
  let { env, states } = host(SECRET, {
    ...vars,
    AI: ai(script) as Env['AI'],
    MODEL_FETCH: () =>
      Promise.resolve(
        modelPage(0.15, 0.5),
      ),
  })
  let dir = dirOf(env)
  await dir.apply({
    entities: [
      { entity: { eid: ADA }, person: {} },
      {
        entity: { eid: '$space' },
        doc: { title: 'ada' },
        space: { slug: 'ada', store: 'ada' },
      },
      {
        entity: { eid: '$seat' },
        member: { space: '$space', person: ADA, role: 'owner' },
      },
    ],
  }, { 'x-yak-person': ADA, 'x-yak-role': 'owner' })
  let space = (await dir.space('ada'))!
  let ctx = state()
  let object = new Builder(ctx, env)
  return {
    env,
    space,
    ctx,
    states,
    object,
    held: { person: ADA, role: 'owner', space: space.eid } as Held,
    // The kernel's way to the object, for a test that goes through a door.
    bound: () => {
      env.BUILDER = {
        idFromName: (name) => name,
        get: () => ({ fetch: (req: Request) => object.fetch(req) }),
      }
    },
  }
}

// A page drawn before the New app screen asked the Operator posts its line
// to the space's old builder door (M-37853): it is said in Ada's
// conversation as a request for a new app, and she is sent there.
let tabled = select({ cols: [col('name')], from: table('sqlite_master') })

test('a line posted to the old builder door goes to the Operator as a new app', async () => {
  let o = await seeded()
  o.bound()
  let form = new FormData()
  form.set('say', 'a recipe box please')
  let out = await apps.fetch(
    new Request('https://ada.yaks.app/api/build', {
      method: 'POST',
      body: form,
      headers: { cookie: await as(ADA) },
    }),
    o.env,
  )
  assertEquals(out.status, 303)
  let to = new URL(out.headers.get('location')!)
  let request = to.pathname.split('/').at(-1)!
  assertEquals(to.pathname, chatPath('ada', request))
  let store = await operatorStore(o.ctx.storage)
  let [asked] = await store.g.read(line`.entity.eid=${request}&*`)
  assertEquals(asked.doc, {
    title: 'a recipe box please',
    body: 'a recipe box please',
  })
  let { new_app, page } = asked.operator_screen as Record<string, unknown>
  assertEquals([new_app, page], [true, 'https://yaks.app/manage/ada/new'])
})

test('the inline contact form reaches the Builder’s contact confirmation command', async () => {
  let o = await seeded()
  let session = crypto.randomUUID(),
    source = crypto.randomUUID(),
    contact = crypto.randomUUID(),
    number = '+12695550142'
  let store = await operatorStore(o.ctx.storage)
  await store.g.apply([
    {
      entity: { eid: session },
      session: {},
      operator_session: { person: ADA, space: o.space.eid, conversation: true },
    },
    {
      entity: { eid: source },
      entry: { session },
      content: { body: `Text me at ${number} when done.` },
    },
    {
      entity: { eid: contact },
      operator_contact: { person: ADA, address: number, source, session },
    },
  ], { trusted: true })
  o.bound()
  let sent: unknown[] = []
  let phone = endpoints(globalThis).open(async (req) => {
    let path = new URL(req.url).pathname
    if (path == '/messaging_profiles') {
      return Response.json({ data: [{ id: 'profile' }] })
    }
    if (path.endsWith('/phone_numbers')) {
      return Response.json({ data: [{ phone_number: '+18885550100' }] })
    }
    sent.push(await req.json())
    return Response.json({ data: { id: crypto.randomUUID() } })
  })
  Object.assign(o.env, {
    PHONE_SENDER: { via: 'telnyx' },
    TELNYX_API: phone.url,
    TELNYX_API_KEY: 'key',
  })
  let post = async (code = '') => {
    let body = new FormData()
    body.set('contact', contact)
    body.set('number', number)
    body.set('agreed', 'yes')
    if (code) body.set('code', code)
    let response = await manage(
      new Request('https://yaks.app/manage/ada/operator?texts=1', {
        method: 'POST',
        headers: { cookie: await as(ADA), origin: 'https://yaks.app' },
        body,
      }),
      o.env,
    )
    return [response.status, await response.json()]
  }
  // As the page writes it, on the contact through the store's `/apply`.
  let write = async (agreed: boolean, code = '') => {
    let response = await manage(
      new Request('https://yaks.app/manage/ada/operator/apply', {
        method: 'POST',
        headers: {
          cookie: await as(ADA),
          origin: 'https://yaks.app',
          'content-type': 'application/json',
        },
        body: JSON.stringify([
          contactConfirm({ contact, number, agreed, code }),
        ]),
      }),
      o.env,
    )
    assertEquals(response.status, 200)
    return confirmedOf(await response.json())
  }
  assertEquals(await write(false), {
    refused: 'Tick the box to agree to texts.',
  })
  let [status, proof] = await post()
  assertEquals([status, proof.pending], [200, true])
  assertEquals((await dirOf(o.env).texting(ADA))?.number, undefined)
  let [code] = String((sent[0] as { text: string }).text).match(/\d{6}/)!
  let wrong = code == '000000' ? '111111' : '000000'
  assertEquals((await post(wrong))[0], 400)
  assertEquals(await write(true, code), { confirmed: number })
  assertEquals(await post(code), [200, { confirmed: number }])
  assertEquals((await dirOf(o.env).texting(ADA))?.number, number)
  assertEquals(sent.length, 2)
})

test('the old builder door refuses a stranger, and takes only a post', async () => {
  let { env } = await seeded()
  let r = await apps.fetch(
    new Request('https://ada.yaks.app/api/build', { method: 'POST' }),
    env,
  )
  assertEquals(r.status, 401)
  let said = await r.json() as { error: { code: string; message: string } }
  assertEquals(said.error.code, 'not_a_writer')
  assertEquals(said.error.message, NOBODY)
  let socket = await apps.fetch(
    new Request('https://ada.yaks.app/api/build', {
      headers: { upgrade: 'websocket' },
    }),
    env,
  )
  assertEquals(socket.status, 405)
})

// An object's directory reads, the `held`th of them kept from answering
// until let go: a seat read still under way.
let holding = (o: { env: Env }, held: number) => {
  let gate = Promise.withResolvers<void>()
  let reads = 0
  let { STORE } = o.env
  o.env.STORE = {
    ...STORE,
    idFromName: (name) => STORE.idFromName(name),
    get: (id) => {
      let stub = STORE.get(id)
      return {
        ...stub,
        fetch: async (req: Request) => {
          if (reads++ == held) await gate.promise
          return stub.fetch(req)
        },
      } as typeof stub
    },
  }
  return {
    asked: () => reads > held,
    reads: () => reads,
    go: () => gate.resolve(),
  }
}

// A page's read of its conversation, as the store's /query is asked it.
let pageRead = (
  space: string,
  headers: Record<string, string> = {},
  asked: Partial<Reading> = {},
) =>
  new Request('https://builder/api/query', {
    method: 'POST',
    headers: { 'x-space-eid': space, 'x-yak-person': ADA, ...headers },
    body: JSON.stringify({
      q: operatorReading({ ...asked, space, page: true }),
    }),
  })

test('a cold Builder reads Updates with the seat it was given and no directory round trip', async () => {
  let o = await seeded([], {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
  })
  let directory = holding(o, Infinity)
  let response = await o.object.fetch(
    new Request('https://builder/api/query', {
      method: 'POST',
      headers: seated(o.space, o.held),
      body: JSON.stringify({ q: updatesRead({ space: o.space.eid }) }),
    }),
  )
  assertEquals(response.status, 200)
  let found = updatesFound(await response.json())
  assertEquals([found?.updates, found?.waiting], [[], 0])
  assertEquals(directory.reads(), 0)
})

test('the kernel’s own read inspects nothing for a member who is not the platform’s admin', async () => {
  let o = await seeded()
  let response = await o.object.fetch(
    new Request('https://builder/api/query', {
      method: 'POST',
      headers: { ...seated(o.space, o.held), [KEPT]: '1' },
      body: JSON.stringify({
        q: operatorInspect({ space: o.space.eid, read: 'work' }),
      }),
    }),
  )
  assertEquals(response.status, 200)
  assertEquals(await response.json(), [])
})

test('a new incarnation makes its store while a seat read is under way', async () => {
  let o = await seeded()
  // What its storage ran before the seat read answered, and in all.
  let ran = 0
  let { sql } = o.ctx.storage
  let exec = sql.exec.bind(sql)
  sql.exec = (...args) => (ran++, exec(...args))
  let seat = holding(o, 0)
  let read = o.object.fetch(pageRead(o.space.eid)).then((r) => r.text())
  await until(() => seat.asked())
  let held = ran
  seat.go()
  await read
  assert(held > (ran - held) / 2, `${held} of ${ran} ran before the seat`)
})

// What a new incarnation owes (a step a deploy reset under its reply) is taken
// up on a wake, which nobody waits on, never behind an answer somebody does:
// the runtime sends an answer on in turns of the object's event loop.
let posted = (o: Awaited<ReturnType<typeof seeded>>, path: string) =>
  o.object.fetch(
    new Request(`https://builder${path}`, {
      method: 'POST',
      headers: path == WAKE || path == WARM
        ? { 'x-yak-kernel': '1' }
        : { 'x-space-eid': o.space.eid, 'x-yak-person': ADA },
      body: '{}',
    }),
  )

let armed = async (o: { ctx: ReturnType<typeof state> }) =>
  (await o.ctx.storage.getAlarm()) != null

test('an alarm from before the Builder was named clears itself when its space is trashed', async () => {
  let o = await seeded()
  await (await o.object.fetch(pageRead(o.space.eid))).text()
  await trashSpace(o.env, dirOf(o.env), o.space, o.held)
  await o.ctx.storage.setAlarm(Date.now())
  await o.object.alarm()
  assertEquals(await armed(o), false)
  assertEquals(o.ctx.pending.size, 0)
})

test('wakes that arrive together still take up owed work', async () => {
  let o = await seeded()
  await (await o.object.fetch(pageRead(o.space.eid))).text()
  await Promise.all(o.ctx.pending)
  let woke = await Promise.all([posted(o, WAKE), posted(o, WAKE)])
  await Promise.all(o.ctx.pending)
  assertEquals([woke.map((r) => r.status), await armed(o)], [[204, 204], true])
})

// A wake answers while the space's standing is still being read: the read
// runs behind the answer (waitUntil), so a slow directory holds no 204.
test('a wake answers while the space’s standing is still being read', async () => {
  let time = clock(Date.now())
  let o = await seeded([], { CLOCK: time })
  await (await o.object.fetch(pageRead(o.space.eid))).text()
  await Promise.all(o.ctx.pending)
  let gate = Promise.withResolvers<void>()
  let real = { fetch: (r: Request) => dirPart.fetch(r, o.env) }
  let asked = 0
  o.env.DIRECTORY = {
    fetch: async (r: Request) => {
      asked++
      await gate.promise
      return real.fetch(r)
    },
  } as unknown as Env['DIRECTORY']
  // Virtual time moves in steps, ten seconds at most, until the answer is in.
  // A wake that waits on the gate never answers, and the test takes milliseconds.
  let answer = posted(o, WAKE).then((r) => r.status)
  let answered = false
  answer.then(() => (answered = true))
  for (let i = 0; i < 100 && !answered; i++) await time.advance(100)
  gate.resolve()
  let woke = await answer
  await Promise.all(o.ctx.pending)
  assertEquals(
    [woke, answered, asked > 0, await armed(o)],
    [204, true, true, true],
  )
})

test('a wake starts nothing the Operator of a trashed space owes', async () => {
  let o = await seeded()
  await (await o.object.fetch(pageRead(o.space.eid))).text()
  await Promise.all(o.ctx.pending)
  await trashSpace(o.env, dirOf(o.env), o.space, o.held)
  await o.ctx.storage.deleteAlarm()
  assertEquals((await posted(o, WAKE)).status, 204)
  assertEquals(await armed(o), false)
})

test('an alarm delivered after a space is erased does not open the Builder store', async () => {
  let { env } = platform(SECRET)
  let ctx = Object.assign(state('', false), {
    id: { name: crypto.randomUUID() },
  })
  using storage = ctx.storage
  let object = new Builder(ctx, env)
  await storage.setAlarm(Date.now())
  await object.alarm()
  assertEquals(await armed({ ctx }), false)
  assertEquals(ctx.pending.size, 0)
  assertEquals(
    asked(storage, tabled)
      .some((row) => row.name == 'entity'),
    false,
  )
})

test('a directory failure leaves a delayed alarm for the Operator', async () => {
  let { env } = platform(SECRET)
  let get = env.STORE.get.bind(env.STORE)
  env.STORE.get = (id) =>
    String(id) == PLATFORM_OBJECT
      ? {
        fetch: () => Promise.reject(new Error('Durable Object is overloaded')),
      }
      : get(id)
  let ctx = Object.assign(state('', false), {
    id: { name: crypto.randomUUID() },
  })
  using storage = ctx.storage
  let object = new Builder(ctx, env)
  let now = Date.now()
  await object.alarm()
  assert((await storage.getAlarm())! >= now + RETRY)
})

test('an alarm sees an erased space in the serving copy while the directory is paused', async () => {
  let id = crypto.randomUUID()
  let time = clock()
  let copy = servingCopy()
  assert(await copy.put(0, line`.entity.eid=${id}`, '[]'))
  let reply = Promise.withResolvers<Response>()
  let directory = { fetch: () => reply.promise }
  let { env } = platform(SECRET, {
    CLOCK: time,
    DIRECTORY: directory,
    SERVING_COPY: { idFromName: (name) => name, get: () => copy },
  })
  let get = env.STORE.get.bind(env.STORE)
  env.STORE.get = (name) =>
    String(name) == PLATFORM_OBJECT ? directory : get(name)
  let ctx = Object.assign(state('', false), { id: { name: id } })
  using storage = ctx.storage
  await storage.setAlarm(Date.now())
  let alarm = new Builder(ctx, env).alarm()
  try {
    await time.advance(STALL)
    await time.advance(0)
    assertEquals(await armed({ ctx }), false)
  } finally {
    reply.resolve(Response.json([], { headers: { [EPOCH]: '0' } }))
    await alarm
  }
})

// What the wiped incarnation opened knew the file before it was emptied, so
// the object restarts rather than read tables that are gone (T-222): once
// the kernel has its answer, never under the wipe that asked, and what the
// work under way fails with is a reset, which the instance reports none of.
test('a wiped Builder drops its alarm and restarts, and the next incarnation finds nothing', async () => {
  let o = await seeded()
  await (await o.object.fetch(pageRead(o.space.eid))).text()
  await Promise.all(o.ctx.pending)
  let failed: boolean[] = [], abort = o.ctx.abort
  o.ctx.abort = (why?: string) => {
    failed.push(redone(new Error(why), () => restarting(o.ctx)))
    abort()
  }
  let wiped = await o.object.fetch(
    new Request('https://builder/wipe', {
      method: 'POST',
      headers: { 'x-yak-kernel': '1' },
    }),
  )
  assertEquals(o.ctx.pitr.aborts, 0)
  assertEquals(await wiped.json(), { ok: true })
  assertEquals(
    [await armed(o), o.ctx.pitr.aborts, failed],
    [false, 1, [true]],
  )
  let tables = asked(o.ctx.storage, tabled)
    .map((r) => String(r.name)).filter((n) => !/^(_cf_|sqlite_)/.test(n))
  assertEquals(tables, [])
})

// A space's Operator is put back to a moment as an app's store is
// (bookmarks.ts, recover.ts): the kernel's alone, the bookmark it is told to
// wake at, and the restart that wakes it there.
test("a space's Operator is put back at the kernel's word alone", async () => {
  let o = await seeded()
  let at = (path: string, init: RequestInit = {}, kernel = true) =>
    o.object.fetch(
      new Request(`https://builder${path}`, {
        ...init,
        headers: kernel ? { 'x-yak-kernel': '1' } : {},
      }),
    )
  assertEquals((await at('/restore', {}, false)).status, 403)
  let { from, to } = await (await at('/restore?at=' + new Date().toISOString()))
    .json()
  assert(from && to, 'no bookmarks')
  let put = await at('/restore', {
    method: 'POST',
    body: JSON.stringify({ bookmark: to }),
  })
  assertEquals(await put.json(), { undo: `undo-${to}` })
  assertEquals(o.ctx.pitr.restore, to)
  await (await at('/restart', { method: 'POST' })).body?.cancel()
  assertEquals(o.ctx.pitr.aborts, 1)
  // The alarm put back moves, since the runtime schedules only a new time.
  let due = Date.now() - 1000
  await o.ctx.storage.setAlarm(due)
  await at('/revive', { method: 'POST' })
  assertEquals(await o.ctx.storage.getAlarm(), due - 1)
})

test('a restored Operator is revived once its restart has reset it', async () => {
  let paths: string[] = []
  let reset = Object.assign(new Error('reset'), { durableObjectReset: true })
  let env = {
    BUILDER: {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: (request: Request) => {
          let { pathname } = new URL(request.url)
          paths.push(pathname)
          return pathname == '/restart'
            ? Promise.reject(reset)
            : Promise.resolve(new Response(null, { status: 204 }))
        },
      }),
    },
  } as unknown as Parameters<typeof operatorRecovery>[0]
  let failed = await operatorRecovery(env, crypto.randomUUID())
    .consume('/restart', (r) => Promise.resolve(r.status), { method: 'POST' })
    .catch((error) => error)
  assertEquals([failed, paths], [reset, ['/restart', '/revive']])
})

test('a preparation leaves storage untouched and a wake takes up owed work after the read', async () => {
  let o = await seeded()
  let sql = driver(o.ctx.storage)
  let beforeWarm = tables(sql)
  let prepared = await posted(o, WARM)
  assertEquals(prepared.status, 204)
  assertEquals(tables(sql), beforeWarm)
  let read = await o.object.fetch(pageRead(o.space.eid))
  await read.text()
  await Promise.all(o.ctx.pending)
  let before = await armed(o)
  let woke = await posted(o, WAKE)
  let after = await o.object.fetch(pageRead(o.space.eid))
  await after.text()
  assertEquals(
    [read.headers.has(OWED), before, woke.status, await armed(o)],
    [true, false, 204, true],
  )
  assertEquals(after.headers.has(OWED), false)
})

// The report of an isolate killed for its memory names what ran then
// (@yaks/durable-object `running`).
let names = () => running().map((r) => r.name)

test('a focused tab names the work its say starts until that work ends', async () => {
  let o = await seeded()
  await (await o.object.fetch(pageRead(o.space.eid))).text()
  let ws = new Pair()[1]
  ws.serializeAttachment({ read: { person: ADA } })
  o.ctx.acceptWebSocket(ws)
  o.object.webSocketMessage(
    ws,
    JSON.stringify({ tab: { visible: true, focused: true } }),
  )
  let during = names()
  assert(during.includes('warm'), during.join())
  assert(during.includes('whereabouts'), during.join())
  await o.ctx.settled()
  await until(() => !names().some((n) => ['warm', 'whereabouts'].includes(n)))
})

test('a session’s step is named while its model is asked', async () => {
  let o = await seeded([{ text: 'Done.' }])
  let model = o.env.AI as unknown as { run: (...a: unknown[]) => unknown }
  let run = model.run.bind(model), during: string[] = []
  model.run = (...args) => {
    during.push(...names())
    return run(...args)
  }
  let sent = await o.object.fetch(
    new Request('https://builder/operator/receive', {
      method: 'POST',
      headers: { 'x-space-eid': o.space.eid, 'x-yak-person': ADA },
      body: JSON.stringify({ say: 'hello', request: { channel: 'web' } }),
    }),
  )
  await sent.text()
  await (await posted(o, WAKE)).body?.cancel()
  await o.ctx.settled()
  assert(
    during.some((n) => ['session_input', 'session_run'].includes(n)),
    during.join(),
  )
  assert(!names().some((n) => n.startsWith('session_')), names().join())
})

test('opening a large conversation history leaves its recent messages readable', async () => {
  let o = await seeded()
  let store = await operatorStore(o.ctx.storage)
  let open = rootOf(o.space.eid, ADA)
  await store.g.apply([{
    entity: { eid: open },
    session: { id: open },
    operator_session: { space: o.space.eid, person: ADA, conversation: true },
  }])
  for (let i = 1; i <= 48; i++) {
    await store.g.apply([{
      entity: { eid: crypto.randomUUID() },
      entry: { session: open, seq: i },
      // about 290 KB each, 13 MiB together: past a read's 12 MiB page
      content: { body: 'Long earlier message. '.repeat(6600) },
    }])
  }
  await store.g.apply(Array.from({ length: 40 }, (_, i) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session: open, seq: i + 49 },
    content: { body: `Recent message ${i + 1}` },
  })))
  let read = (args: { from?: number } = {}) =>
    o.object.fetch(
      pageRead(o.space.eid, {}, { open, ...args }),
    )
  let history = await read({ from: 0 })
  assertEquals(history.status, 400)
  assertStringIncludes((await history.json()).message, 'too large to read')
  let recent = await read()
  assertEquals(recent.status, 200)
  let html = readingOf(await recent.json())?.html ?? ''
  assertStringIncludes(html, 'Recent message 40')
  assert(!html.includes('Long earlier message'))
})

test('a wake beside an answer still under way leaves the work to the wake behind that answer', async () => {
  let o = await seeded()
  let seat = holding(o, 0)
  let read = o.object.fetch(pageRead(o.space.eid))
  await until(() => seat.asked())
  await (await posted(o, WAKE)).body?.cancel()
  let beside = await armed(o)
  seat.go()
  let answer = await read
  await answer.text()
  await posted(o, WAKE)
  await Promise.all(o.ctx.pending)
  assertEquals([beside, answer.headers.has(OWED), await armed(o)], [
    false,
    true,
    true,
  ])
})

test('the door wakes a space’s object behind an answer that says it owes work', async () => {
  let o = await seeded([], { CLOCK: clock(Date.now()) })
  // The wake goes on behind the answer; the runtime keeps it, as this does.
  let behind: Promise<void>[] = []
  let answer = await within(
    {},
    {},
    () => builderOf(o.env, o.space.eid)(() => pageRead(o.space.eid)),
    undefined,
    { retain: (work) => behind.push(work) },
  )
  assertEquals(answer.status, 200)
  await Promise.all(behind)
  let ctx = [...o.states].find(([name]) => name.startsWith('builder '))![1]
  await Promise.all(ctx.pending)
  assertEquals(await armed({ ctx }), true)
})

test('speculative wakes share a space window, and owed work still gets its wake', async () => {
  let { env } = platform(SECRET)
  let one = crypto.randomUUID(), two = crypto.randomUUID()
  let wakes: string[] = [], pending: Promise<void>[] = []
  env.BUILDER = {
    idFromName: (name) => name,
    get: (id) => ({
      fetch: (req) => {
        if (new URL(req.url).pathname == WAKE) {
          wakes.push(String(id))
          return Promise.resolve(new Response(null, { status: 204 }))
        }
        return Promise.resolve(
          new Response('ok', { headers: { [OWED]: '1' } }),
        )
      },
    }),
  }
  await within(
    {},
    {},
    async () => {
      for (let n = 0; n < 20; n++) woken(env, one)
      woken(env, two)
      let answer = await builderOf(env, one)(() =>
        new Request('https://builder/api/query')
      )
      await answer.body?.cancel()
    },
    undefined,
    { retain: (work) => pending.push(work) },
  )
  await Promise.all(pending)
  assertEquals(wakes, [one, two, one])
})

test('starting the Builder is the kernel’s alone', async () => {
  let o = await seeded()
  for (let path of [WAKE, WARM]) {
    let r = await o.object.fetch(new Request(`https://builder${path}`))
    assertEquals(r.status, 403)
    await r.body?.cancel()
  }
})

// Its first request, before anything has made the Operator: the write owes
// the Operator's run all the same.
test('a cold send confirms its request before the caller wakes the Operator', async () => {
  let o = await seeded([{ text: 'Done.' }])
  let model = o.env.AI as unknown as ReturnType<typeof ai>
  let r = await o.object.fetch(
    new Request('https://builder/operator/receive', {
      method: 'POST',
      headers: { 'x-space-eid': o.space.eid, 'x-yak-person': ADA },
      body: JSON.stringify({ say: 'hello', request: { channel: 'web' } }),
    }),
  )
  assertEquals([r.status, r.headers.has(OWED), model.asked.length], [
    202,
    true,
    0,
  ])
  await r.body?.cancel()
  assertEquals(await armed(o), true)
  assertEquals((await posted(o, WAKE)).status, 204)
  while (o.ctx.pending.size) await Promise.all(o.ctx.pending)
  assertEquals(model.asked.length, 1)
})

// A long step in one conversation held a line in another until it ended: 71 s
// in production (T-10783).
test("a line is taken up while another conversation's step outlasts the alarm's slice", async () => {
  // Moved before the object is made, whose alarm keeps the clock it finds.
  let real = Date.now, ahead = 0
  Date.now = () => real() + ahead
  using _clock = { [Symbol.dispose]: () => void (Date.now = real) }
  let o = await seeded([{ text: 'One.' }, { text: 'Two.' }])
  let bo = crypto.randomUUID()
  await dirOf(o.env).apply({
    entities: [
      { entity: { eid: bo }, person: {} },
      {
        entity: { eid: '$seat' },
        member: { space: o.space.eid, person: bo, role: 'editor' },
      },
    ],
  }, { 'x-yak-kernel': '1' })
  let gate = Promise.withResolvers<void>(), asked: string[] = []
  let model = o.env.AI as unknown as { run: (...a: unknown[]) => unknown }
  let run = model.run.bind(model)
  model.run = async (...args) => {
    // A step's request offers tools; an embedding's or a title's has none.
    let said = JSON.stringify(args[1])
    if ((args[1] as { tools?: unknown }).tools) {
      let slow = said.includes('slow words')
      asked.push(slow ? 'slow' : 'quick')
      if (slow) await gate.promise
    }
    return run(...args)
  }
  let say = async (person: string, words: string) => {
    let r = await o.object.fetch(
      new Request('https://builder/operator/receive', {
        method: 'POST',
        headers: { 'x-space-eid': o.space.eid, 'x-yak-person': person },
        body: JSON.stringify({ say: words, request: { channel: 'web' } }),
      }),
    )
    await r.body?.cancel()
    assertEquals(r.status, 202)
  }
  try {
    await say(ADA, 'slow words')
    await o.object.alarm()
    await until(() => asked.includes('slow'))
    ahead = 11_000
    await say(bo, 'quick words')
    await o.object.alarm()
    await until(() => asked.includes('quick'))
  } finally {
    gate.resolve()
    while (o.ctx.pending.size) await Promise.all(o.ctx.pending)
  }
})

// The space is switched between two incarnations of its object, as a deploy
// switches it.
test('a conversation begun in the object goes on in yak-model once its space is switched', async () => {
  let o = await seeded([{ text: 'One.' }, { text: 'Two.' }])
  Object.assign(o.ctx, { id: { name: o.space.eid } })
  let object = o.object
  o.env.BUILDER = {
    idFromName: (name) => name,
    get: () => ({ fetch: (req: Request) => object.fetch(req) }),
  }
  let relay = spaceDoor(o.env), relayed: string[] = []
  let bound = {
    STORE: o.env.STORE,
    BUILDER: o.env.BUILDER,
    ERRORS: o.env.ERRORS,
    STEPS: {
      effectFor: (...said: Parameters<typeof relay.effectFor>) => {
        relayed.push(said[1])
        return relay.effectFor(...said)
      },
    },
  } as unknown as Parameters<typeof modelWorker.fetch>[1]
  let { ROOMS, worked } = roomsOf((ctx) => new ModelRoom(ctx, bound))
  Object.assign(bound, { ROOMS })
  o.env.SPACE_STEPS = {
    fetch: (request: Request) =>
      modelWorker.fetch(request, bound, { waitUntil: () => {} }),
  } as unknown as Env['SPACE_STEPS']
  let replies = async () => {
    let r = await object.fetch(
      new Request(`https://builder${GRAPH}`, {
        method: 'POST',
        headers: { 'x-yak-kernel': '1', 'x-space-eid': o.space.eid },
        body: JSON.stringify({
          q: '.output&.content&.entry&*&.order=entry.seq',
        }),
      }),
    )
    let said = await r.text()
    assertEquals(r.status, 200, said)
    return JSON.parse(said) as Bundle[]
  }
  let say = async (words: string, count: number) => {
    let r = await object.fetch(
      new Request('https://builder/operator/receive', {
        method: 'POST',
        headers: { 'x-space-eid': o.space.eid, 'x-yak-person': ADA },
        body: JSON.stringify({ say: words, request: { channel: 'web' } }),
      }),
    )
    await r.body?.cancel()
    assertEquals(r.status, 202)
    await object.alarm()
    await until(async () => (await replies()).length >= count, {
      label: `reply ${count}`,
    })
    do while (o.ctx.pending.size) await Promise.all(o.ctx.pending)
    while (await worked())
  }
  await say('first words', 1)
  assertEquals(relayed, [])
  o.env.OPERATOR_STEPS_SPACES = o.space.eid
  object = new Builder(o.ctx, o.env)
  await say('second words', 2)
  let said = await replies()
  assertEquals(
    said.map((b) => (b.content as { body: string }).body),
    ['One.', 'Two.'],
  )
  let sessions = said.map((b) => (b.entry as { session: string }).session)
  assertEquals(new Set(sessions).size, 1)
  assert(relayed.includes('operator_arrive'), relayed.join())
  assert(relayed.includes('session_run'), relayed.join())
})

// A write holds an object's answer until storage confirms it.
test('a new incarnation answers a chat page writing nothing first', async () => {
  let o = await seeded()
  o.env.CF_VERSION_METADATA = { id: 'v1', timestamp: '2026-11-07T00:00:00Z' }
  await o.object.fetch(pageRead(o.space.eid)).then((r) => r.text())
  while (o.ctx.pending.size) await Promise.all(o.ctx.pending)
  let wrote: string[] = []
  let { sql } = o.ctx.storage
  let exec = sql.exec.bind(sql)
  sql.exec = (query, ...args) => {
    if (!/^\s*(select|pragma)/i.test(query)) wrote.push(query)
    return exec(query, ...args)
  }
  let again = new Builder(o.ctx, o.env)
  let answer = await again.fetch(
    pageRead(o.space.eid),
  )
  await answer.text()
  assertEquals(wrote, [])
})

test('an object takes the space and seat the kernel read, and reads them itself only for a caller that read none', async () => {
  let o = await seeded()
  let seat = holding(o, Infinity)
  let ask = async (headers: Record<string, string>) => {
    let r = await o.object.fetch(
      pageRead(o.space.eid, headers),
    )
    await r.body?.cancel()
    return [r.status, seat.reads()]
  }
  assertEquals([
    await ask(seated(o.space, { person: ADA, role: 'owner' })),
    await ask(seated(o.space, { person: ADA, role: 'viewer' })),
    await ask({}),
  ], [[200, 0], [403, 0], [200, 1]])
})

test('an Operator stops answering a person as soon as their seat is removed', async () => {
  let o = await seeded()
  let person = crypto.randomUUID(), seat = crypto.randomUUID()
  let directory = dirOf(o.env)
  let owner = { 'x-yak-person': ADA, 'x-yak-role': 'owner' }
  await directory.apply({
    entities: [
      { entity: { eid: person }, person: {} },
      {
        entity: { eid: seat },
        member: { space: o.space.eid, person, role: 'editor' },
      },
    ],
  }, owner)
  let ask = async () => {
    let answer = await o.object.fetch(
      new Request('https://builder/api/query?q=.draft', {
        headers: { 'x-space-eid': o.space.eid, 'x-yak-person': person },
      }),
    )
    await answer.body?.cancel()
    return answer.status
  }
  assertEquals(await ask(), 200)
  await directory.apply({
    entities: [{ entity: { eid: seat }, $delete: true }],
  }, owner)
  assertEquals(await ask(), 403)
})

// The Operator page's own doors onto its store (operator-api.ts), through the
// kernel as the person signed in: what one member writes there, another who
// shares the space never reads.
test('the Operator page reads and writes its store through the kernel as the person signed in', async () => {
  let o = await seeded()
  let BEA = crypto.randomUUID()
  await dirOf(o.env).apply({
    entities: [
      { entity: { eid: BEA }, person: {} },
      {
        entity: { eid: crypto.randomUUID() },
        member: { space: o.space.eid, person: BEA, role: 'editor' },
      },
    ],
  }, { 'x-yak-person': ADA, 'x-yak-role': 'owner' })
  o.env.BUILDER = {
    idFromName: (name) => name,
    get: () => ({ fetch: (req: Request) => o.object.fetch(req) }),
  }
  let door = async (person: string, path: string, init: RequestInit = {}) =>
    await manage(
      new Request(`https://yaks.app/manage/ada/operator/${path}`, {
        ...init,
        headers: { cookie: await as(person), origin: 'https://yaks.app' },
      }),
      o.env,
    )
  let eid = draftEid(ADA, 'operator')
  let wrote = await door(ADA, 'apply', {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid },
      draft: { by: ADA, place: 'operator', text: 'Plan the bake sale' },
      typed: { over: '' },
    }]),
  })
  let drafts = async (person: string) =>
    (await (await door(person, 'query?q=.draft')).json() as {
      draft: { text: string }
    }[]).map((b) => b.draft.text)
  assertEquals(wrote.status, 200)
  await wrote.body?.cancel()
  assertEquals(await drafts(ADA), ['Plan the bake sale'])
  assertEquals(await drafts(BEA), [])
})

// Whether a request offered a tool, or named it in tool_load's list.
let offers = (asked: string, name: string) =>
  asked.includes(`"name":"${name}"`) || asked.includes(`- ${name}:`)

// A Discord server o's space added the bot to, its room BARN holding `room`
// (newest first) as the bot reads it back. `asked` gathers each read and
// post, `says` brings Ann's words there, and `restore` puts fetch back.
let SERVER = '81384788765712384', BARN = '1310777'
// What the bot reads of the server and its room.
let VIEW = String(1 << 10)
let PLACE: Record<string, unknown> = {
  [`/channels/${BARN}`]: {
    id: BARN,
    type: 0,
    guild_id: SERVER,
    name: 'barn',
    topic: 'party planning',
  },
  [`/guilds/${SERVER}`]: {
    id: SERVER,
    name: 'Barn Folk',
    icon: 'abc',
    roles: [
      { id: SERVER, name: '@everyone', permissions: VIEW, position: 0 },
      { id: 'mod', name: 'Mod', permissions: '0', position: 1 },
    ],
  },
}
let roomed = async (
  o: Awaited<ReturnType<typeof seeded>>,
  room: {
    id: string
    name: string
    content: string
    reply_to?: string
    at?: string
  }[],
) => {
  let name = `connection:${crypto.randomUUID()}`
  let connection = heldEid(name)
  await meta(o.env).apply([
    registration('discord', { id: 'app', secret: 's', bot: 'BOT' }),
    heldConnection(
      { integration: 'discord', owner: o.space.eid, account: SERVER },
      name,
    ),
  ], KERNEL)
  let store = await operatorStore(o.ctx.storage)
  let messages = () =>
    room.map(({ id, name, content, reply_to, at }) => ({
      id,
      ...reply_to ? { message_reference: { message_id: reply_to } } : {},
      channel_id: BARN,
      author: { id: name, username: name },
      content,
      timestamp: at ?? `2026-11-20T05:3${id}:00.000Z`,
    }))
  let asked: string[] = []
  let was = globalThis.fetch
  globalThis.fetch = (input, init) => {
    let url = new URL(String(input instanceof Request ? input.url : input))
    if (url.host != 'discord.com') return was(input, init)
    asked.push(url.pathname.split('/').at(-1) + url.search)
    let before = url.searchParams.get('before')
    let one = url.pathname.match(/\/messages\/(\d+)$/)?.[1]
    let place = PLACE[url.pathname.replace('/api/v10', '')]
    let member = url.pathname.match(/\/members\/(\w+)$/)?.[1]
    return Promise.resolve(Response.json(
      place
        ? place
        : member
        ? { user: { id: member, username: member }, roles: ['mod'] }
        : one
        ? messages().find((m) => m.id == one)
        : url.pathname.endsWith('/messages') && before
        ? messages().filter((m) => Number(m.id) < Number(before))
          .slice(0, Number(url.searchParams.get('limit')))
        : url.pathname.endsWith('/channels')
        ? [{ id: BARN, name: 'barn', type: 0 }]
        : { id: 'r1' },
    ))
  }
  o.bound()
  // Ann says `text` as message `id`, naming the bot unless `more` says
  // otherwise: as whoever the kernel finds her to be, or as `person`; and the
  // turn it starts ends.
  let says = async (
    id: string,
    text: string,
    person?: string,
    reply_to?: string,
    more: Partial<Said> = {},
  ) => {
    let said: Said = {
      ...reply_to ? { reply_to } : {},
      id,
      room: BARN,
      server: SERVER,
      author: { id: 'Ann', name: 'Ann' },
      text,
      at: `2026-11-20T05:4${id.at(-1)}:00.000Z`,
      addressed: 'mention' as const,
      ...more,
    }
    if (!person) await arrived(o.env, discord, said)
    else {
      let r = await o.object.fetch(
        new Request('https://builder/operator/chat', {
          method: 'POST',
          headers: {
            'x-yak-kernel': '1',
            'x-space-eid': o.space.eid,
            'x-yak-person': person,
          },
          body: JSON.stringify({ via: 'discord', connection, said }),
        }),
      )
      await r.body?.cancel()
    }
    while (o.ctx.pending.size) await Promise.all(o.ctx.pending)
  }
  return {
    connection,
    store,
    asked,
    says,
    restore: () => (globalThis.fetch = was),
    model: () =>
      (o.env.AI as unknown as ReturnType<typeof ai>).asked.map((a) =>
        JSON.stringify(a)
      ),
  }
}
let VAULTED = vaulted()

// These cases check the Builder's chat behavior. The directory serves the
// same graph operations in RAM, and the Builder keeps its own SQLite store.
let roomOperator = async (script: Turn[] = []) => {
  let fixture = await seeded(
    script,
    VAULTED,
    (secret, vars) => hosting(preparedPlatform(secret, vars)),
  )
  let directory = meta(fixture.env)
  let discord = seeds().filter((integration) => integration.chat == 'discord')
  await directory.apply(await install(() => [], discord), KERNEL)
  return fixture
}

// A guest names the Operator in a room it does not hear in full, replying
// to a message there: the door takes their words into their own
// conversation, after the chain they reply to and what was said there since
// its last answer, read back by the bot that heard the room, which names
// the room. The Operator's answer is a message to post in the same
// room, answering it, through that bot. Brought again, it is the same message.
// Ada, in her chat on the page, then asks the Operator to take up the
// guest's request: the web turn answers them where they asked, in any room
// of the space, as a reply to their message, and tells Ada so in her chat
// (T-2120, T-2337).
test('a Discord mention from a guest is heard and answered in its room, and a web turn answers it there too', async () => {
  let o = await roomOperator([
    { text: 'It opens at nine.' },
    {
      calls: [{
        name: 'chat_send',
        arguments: { room: BARN, message: '10', text: 'Bring folding chairs.' },
      }],
    },
    { text: 'Replied to Ann in #barn.' },
  ])
  let guest = 'c0000000-0000-4000-8000-0000000000c1'
  await dirOf(o.env).apply({
    entities: [{ entity: { eid: guest }, person: {} }],
  }, { 'x-yak-kernel': '1' })
  let r = await roomed(o, [{ id: '9', name: 'Bo', content: "I'll bring pie" }])
  let said = {
    id: '10',
    room: BARN,
    server: SERVER,
    author: { id: '4242', name: 'Ann' },
    text: 'when does the barn open?',
    at: '2026-11-20T05:40:00.000Z',
    addressed: 'mention',
    reply_to: '9',
  }
  let post = async () => {
    let answer = await o.object.fetch(
      new Request('https://builder/operator/chat', {
        method: 'POST',
        headers: {
          'x-yak-kernel': '1',
          'x-space-eid': o.space.eid,
          'x-yak-person': guest,
        },
        body: JSON.stringify({
          via: 'discord',
          connection: r.connection,
          said,
        }),
      }),
    )
    await answer.body?.cancel()
    while (o.ctx.pending.size) await Promise.all(o.ctx.pending)
    return answer.status
  }
  let statuses: number[] = [], read: string[] = []
  try {
    statuses = [await post(), await post()]
    read = r.asked.filter((a) => a.startsWith('messages'))
    let web = await o.object.fetch(
      new Request('https://builder/operator/receive', {
        method: 'POST',
        headers: { 'x-space-eid': o.space.eid, 'x-yak-person': ADA },
        body: JSON.stringify({
          say: "answer Ann's question in Discord",
          request: { channel: 'chat' },
        }),
      }),
    )
    await web.body?.cancel()
    while (o.ctx.pending.size) await Promise.all(o.ctx.pending)
  } finally {
    r.restore()
  }
  assertEquals(statuses, [202, 200])
  let asked = r.model()
  assertEquals(asked.length, 3)
  let stranger =
    '(unverified: a Discord account linked to nobody here; not a member of ada)'
  assertStringIncludes(
    asked[0],
    `On Discord in #barn (room ${BARN}, message 10, replying to 9), naming you, from Ann ${stranger}: when does the barn open?`,
  )
  assertStringIncludes(asked[0], `(message 9) Bo ${stranger}: I'll bring pie`)
  // It opens with what anyone there sees, read by the bot (Discord's
  // `basics`, @yaks/chat `setting`).
  assertStringIncludes(
    asked[0],
    `Where this is: the Discord server “Barn Folk” (id ${SERVER}; its icon is https://cdn.discordapp.com/icons/${SERVER}/abc.png?size=512), in #barn (id ${BARN}), whose topic is “party planning”.\\nTalking here, with their roles in the server: `,
  )
  assertStringIncludes(asked[0], `Bo ${stranger}, id Bo: Mod`)
  // A guest keeps the general tools, api_call reading what a member there
  // sees among them (chat_test.ts), and nothing that changes or sends.
  for (
    let [door, held] of [
      ['feedback', true],
      ['api_call', true],
      ['graph_apply', false],
    ] as const
  ) {
    assertEquals(offers(asked[0], door), held, door)
  }
  let posted = await r.store.g.read(
    line`.chat_message.connection=${r.connection}&.deliver&*`,
  )
  let body = (b: Bundle) => (b.doc as { body: string }).body
  let answer = posted.find((b) => body(b) == 'It opens at nine.')!
  // Posted, it holds the id Discord gave it.
  assertEquals(answer?.chat_message, {
    via: 'discord',
    connection: r.connection,
    reply_to: said.id,
    message_id: 'r1',
  })
  assertEquals((answer.deliver as { to: string }).to, roomEid('discord', BARN))
  // Read back before the words, then posted there.
  assertEquals(read, ['messages?before=10&limit=30', 'messages'])
  // The web turn holds chat_send, and its message replies to the guest's.
  assert(offers(asked[1], 'chat_send'))
  assertEquals(
    posted.map((b) => [
      body(b),
      (b.chat_message as { reply_to?: string }).reply_to,
      (b.deliver as { to: string }).to,
    ]).sort(),
    [
      ['Bring folding chairs.', '10', roomEid('discord', BARN)],
      ['It opens at nine.', '10', roomEid('discord', BARN)],
    ],
  )
  let told = await r.store.g.read(
    line`.entry.session=${
      rootOf(o.space.eid, ADA)
    }&.output&.content&.order=entry.seq&.fields=content.body`,
  )
  assertEquals(
    told.map((b) => (b.content as { body: string }).body).at(-1),
    'Replied to Ann in #barn.',
  )
  // The words are kept as the room's messages, with what was read back.
  let kept = await r.store.g.read(
    line`.chat_message.room=${
      roomEid('discord', BARN)
    }&.fields=chat_message.message_id`,
  )
  assertEquals(
    kept.map((b) => (b.chat_message as { message_id: string }).message_id)
      .sort(),
    ['10', '9'],
  )
})

// Two people talk with one Operator in a room, each in their own thread
// (T-2356): Ada's turn, after Matt's, is told of his thread, both in its line
// of other threads and in the room's messages, each marked with its thread.
// It wakes Matt's thread with a note, which tells Matt in the room. Which
// threads a turn is told of, and what of each, is operator-threads_test.ts's;
// how a room's messages are marked, operator-rooms_test.ts's.
test("a turn in a room knows the room's other threads, and wakes one", async () => {
  let note = {
    name: 'session_send',
    arguments: {
      say: "The explainer's owner is now Bo; tell Matt.",
    } as Record<string, unknown>,
  }
  let o = await roomOperator([
    { text: "I'll tell you when its owner changes." },
    { calls: [note] },
    { text: 'Done.' },
    {
      calls: [{
        name: 'chat_send',
        arguments: {
          message: '1',
          text: "@Matt, the explainer's owner is now Bo.",
        },
      }],
    },
    { text: 'Told Matt.' },
  ])
  let MATT = 'a0000000-0000-4000-8000-00000000a77e'
  let matts = rootOf(o.space.eid, MATT)
  note.arguments.session = matts
  await dirOf(o.env).apply({
    entities: [
      { entity: { eid: MATT }, person: {} },
      {
        entity: { eid: '$seat' },
        member: { space: o.space.eid, person: MATT, role: 'editor' },
      },
    ],
  }, { 'x-yak-person': ADA, 'x-yak-role': 'owner' })
  let ask = "tell me when the explainer's owner changes"
  let now = new Date().toISOString()
  let r = await roomed(o, [{ id: '1', name: 'Matt', content: ask, at: now }])
  try {
    await r.says('1', ask, MATT, undefined, {
      author: { id: 'Matt', name: 'Matt' },
      at: now,
    })
    await r.says('2', 'make Bo the owner of the explainer', ADA, undefined, {
      author: { id: 'Ada', name: 'Ada' },
      at: now,
    })
  } finally {
    r.restore()
  }
  let [matt, ada] = r.model()
  let woken = r.model().find((m) => m.includes('A note from your thread'))!
  assertStringIncludes(
    ada,
    `- Matt's thread (session ${matts}): last said ${
      now.slice(0, 16).replace('T', ' ')
    } “tell me when the explainer's owner changes”; you answered “I'll tell you when its owner changes.”`,
  )
  assertMatch(ada, /\(message 1\) Matt \([^)]*\) \[Matt's thread\]: tell me/)
  // Matt's own turn came before Ada said anything: it has no other thread.
  assert(!matt.includes("'s thread (session"))
  // Matt's thread is woken with Ada's note, as her thread's words, and tells
  // Matt in the room, replying to what he asked.
  assertStringIncludes(
    woken,
    `A note from your thread with Ada (owner here)`,
  )
  assertStringIncludes(woken, "The explainer's owner is now Bo; tell Matt.")
  let told = await r.store.g.read(
    line`.chat_message.reply_to=1&.deliver.to=${roomEid('discord', BARN)}&*`,
  )
  assertEquals(
    told.map((b) => (b.doc as { body: string }).body).sort(),
    [
      "<@Matt>, the explainer's owner is now Bo.",
      "I'll tell you when its owner changes.",
    ],
  )
})

// The room a space chose for its Operator to hear in full, chosen by its
// owner on the Operator's settings page (chat.ts `choose`): everything said
// there is heard in the room's one conversation, each line kept as its
// writer's, and framed as not said to it; it answers what is for it and
// passes the rest, which posts nothing. Where words heard in a server go,
// edits and names typed elsewhere included, is chat_test.ts's; which edits
// are taken, operator-channels_test.ts's.
test('in the room a space chose, the Operator hears everyone and answers only what is for it', async () => {
  let o = await seeded(
    [{ text: 'It opens at nine.' }, { text: PASS }],
    VAULTED,
  )
  o.bound()
  let name = `connection:${crypto.randomUUID()}`
  let connection = heldEid(name)
  let [SERVER, BARN] = ['81384788765712384', '1310777']
  await dirOf(o.env).apply({
    entities: [
      heldConnection(
        { integration: 'discord', owner: o.space.eid, account: SERVER },
        name,
      ),
    ],
  }, { 'x-yak-kernel': '1' })
  let form = new FormData()
  form.set('connection', connection)
  form.set('room', BARN)
  let chose = await manage(
    new Request('https://yaks.app/manage/ada/operator?chat=1', {
      method: 'POST',
      body: form,
      headers: { cookie: await as(ADA), origin: 'https://yaks.app' },
    }),
    o.env,
  )
  assertEquals(chose.status, 303)
  let n = 0
  let say = async (name: string, text: string) => {
    await arrived(o.env, discord, {
      id: `13100000000000000${++n}`,
      room: BARN,
      server: SERVER,
      author: { id: name, name },
      text,
      at: '2026-11-20T05:40:00.000Z',
    })
    while (o.ctx.pending.size) await Promise.all(o.ctx.pending)
  }
  await say('Ann', 'does anyone know when the barn opens?')
  await say('Bo', 'who is bringing pie?')
  let model = o.env.AI as unknown as ReturnType<typeof ai>
  let asked = model.asked.map((a) => JSON.stringify(a))
  assertEquals(asked.length, 2)
  assertStringIncludes(
    asked[0],
    `On Discord in a room (room ${BARN}, message 131000000000000001), which you hear but were not addressed in, from Ann (unverified: a Discord account linked to nobody here; not a member of ada): does anyone know`,
  )
  assertStringIncludes(asked[0], 'These words were not said to you.')
  let store = await operatorStore(o.ctx.storage)
  let words = await store.g.read(
    '.entry.session&.intake&.fields=entry.session,created.by',
  )
  assertEquals(
    new Set(words.map((b) => (b.entry as { session: string }).session)).size,
    1,
  )
  let by = words.map((b) => (b.created as { by: string }).by)
  assertEquals(new Set(by).size, 2)
  assert(!by.includes(ADA))
  let posted = await store.g.read(
    line`.chat_message.connection=${connection}&.deliver&*`,
  )
  assertEquals(posted.map((b) => (b.doc as { body: string }).body), [
    'It opens at nine.',
  ])
})

// A voice room's audio streams in under the guest who stands for the room
// (chat-voice.ts `roomCall`), who holds no seat here: the kernel's sealed
// ticket lets it through to the call, which answers it rather than the
// door refusing a stranger's write.
test("a voice room's stream reaches its call under a guest who holds no seat", async () => {
  let o = await seeded()
  o.bound()
  let errors: Bundle[][] = []
  let env = {
    ...o.env,
    ERRORS: { send: (s: Bundle[]) => Promise.resolve(void errors.push(s)) },
  }
  let ticket: Ticket = {
    space: o.space.eid,
    person: crypto.randomUUID(),
    call: 'discord:lounge:1',
    from: '4243',
    to: 'lounge',
    via: 'discord',
    at: Date.now(),
    room: {
      via: 'discord',
      connection: crypto.randomUUID(),
      server: '81384788765712384',
      room: 'lounge',
    },
  }
  let sealed = await seal('call', ticket, env.SESSION_SECRET!)
  let r = await within(env, {}, () =>
    streamDoor(
      new Request(
        `https://yaks.app/discord/stream?call=${encodeURIComponent(sealed)}`,
        { headers: { upgrade: 'websocket' } },
      ),
      env,
    ))
  // Speech is off in this test, so the call itself turns it away.
  assertEquals(r.status, 404)
  await until(() => errors.length > 0)
  assertEquals(
    (errors[0][0].exception as { value: string }).value,
    "A call's stream was refused: speech is off",
  )
})

// A call in a Discord voice room of Ada's space, Ann's account linked to
// her, and its way to ask the Operator as whoever spoke last.
let voiced = async (o: Awaited<ReturnType<typeof seeded>>) => {
  let r = await roomed(o, [])
  await meta(o.env).apply([
    heldConnection({
      integration: 'discord-account',
      owner: ADA,
      account: 'ann',
    }),
  ], KERNEL)
  let room = {
    via: 'discord',
    connection: r.connection,
    server: SERVER,
    room: BARN,
  }
  let stream = new URL(await roomCall(o.env, o.space, room, 'ann'))
  let ticket =
    (await opened<Ticket>('call', stream.searchParams.get('call')!, SECRET))!
  let operator = operating(r.store, o.env)
  let c = await calling(o.env, operator, o.space, ticket, () => undefined, {
    setup: setupOf(o.env, { voice_model: 'claude-haiku-5-5' }),
    perMinute: 0,
    hangup: () => Promise.resolve(),
    line: 'discord',
  })
  return {
    r,
    spoke: c.around.spoke!,
    ask: c.asking('claude-haiku-5-5', ticket.call),
  }
}

test("a voice request waits for the current Discord speaker's identity", async () => {
  let o = await roomOperator()
  let { r, spoke, ask } = await voiced(o)
  try {
    spoke('ann')
    await ask('Ann asks.')
    spoke('bo')
    await ask('Bo asks.')
    let rows = await r.store.g.read(
      '.operator_arrival&.order=doc.title&.fields=operator_arrival.writer',
    )
    assertEquals(
      rows.map((row) => (row.operator_arrival as { writer?: string })?.writer),
      [ADA, guestId('discord', 'bo')],
    )
  } finally {
    r.restore()
  }
})

// What the talking model asks is its own summary of what was said, so a
// member's ask after anyone else spoke since their last may carry the
// other's words: it is `heard`, and its privileged act waits for their tap.
test("a member's voice ask after someone else spoke since their last is heard", async () => {
  let o = await roomOperator()
  let { r, spoke, ask } = await voiced(o)
  try {
    let heard = async (...said: string[]) => {
      for (let s of said) spoke(s)
      let title = crypto.randomUUID()
      await ask(title)
      let [row] = await r.store.g.read(
        line`.operator_arrival .doc.title=${title} .fields=heard`,
      )
      return !!row.heard
    }
    assertEquals(
      [
        await heard('ann'),
        await heard(),
        await heard('bo', 'ann'),
        await heard(),
        await heard('bo'),
        await heard('ann'),
      ],
      [false, false, true, false, true, true],
    )
  } finally {
    r.restore()
  }
})

// A file is named by its hash, so a write naming one is taken from the kernel
// alone, which has just kept its bytes: anybody's could be named otherwise.
test('words sent with a file are taken in once from the kernel, and never from a browser', async () => {
  let o = await seeded()
  o.bound()
  let sending = (address: string) => ({
    id: crypto.randomUUID(),
    say: 'Read this.',
    request: { channel: 'chat', administrative: true },
    files: [{ name: 'a.txt', media_type: 'text/plain', address, size: 3 }],
  })
  let sent = sending('a'.repeat(64)), forged = sending('b'.repeat(64))
  for (let _ of [1, 2]) {
    let [row] = await storeSend(o.env, o.space, o.held, sent)
    assertEquals(row.entity.eid, sent.id)
  }
  await assertRejects(() =>
    storeSend(o.env, o.space, o.held, {
      ...sending('c'.repeat(64)),
      replyTo: { id: crypto.randomUUID(), text: 'Not theirs' },
    })
  )
  let refused = await manage(
    new Request('https://yaks.app/manage/ada/operator/apply', {
      method: 'POST',
      headers: {
        cookie: await as(ADA),
        origin: 'https://yaks.app',
        'content-type': 'application/json',
        [KEPT]: '1',
      },
      body: JSON.stringify(operatorSend(ADA, forged)),
    }),
    o.env,
  )
  assertEquals(refused.status, 403)
  let store = await operatorStore(o.ctx.storage)
  let kept = await store.g.read(line`.attachment&*`)
  assertEquals(
    kept.filter((b) => (b.attachment as { message: string }).message == sent.id)
      .map((b) => (b.attachment as { artifact: string }).artifact),
    ['a'.repeat(64)],
  )
  assertEquals(
    kept.some((b) =>
      (b.attachment as { artifact: string }).artifact != 'a'.repeat(64)
    ),
    false,
  )
  let [item, none] = await store.g.get([sent.id, forged.id])
  assertEquals((item.doc as { body: string }).body, 'Read this.')
  assertEquals(
    !!(item.operator_arrival as { administrative?: boolean }).administrative,
    false,
  )
  assertEquals(none?.operator_arrival, undefined)
})

test("a page's turn timing is recorded for its person's own words alone", async () => {
  let o = await seeded()
  o.bound()
  let rows: unknown[] = []
  Object.assign(o.env, {
    ERRORS: {
      send: (sent: unknown[]) => Promise.resolve(void rows.push(...sent)),
    },
  })
  let turn = crypto.randomUUID()
  await storeSend(o.env, o.space, o.held, {
    id: turn,
    say: 'How long?',
    request: { channel: 'chat' },
  })
  let timed = async (turn: string) => {
    rows.length = 0
    let answer = await manage(
      new Request('https://yaks.app/manage/ada/operator?turn-timing=1', {
        method: 'POST',
        headers: { cookie: await as(ADA), origin: 'https://yaks.app' },
        body: JSON.stringify({ turn, ms: 40, at: Date.now(), name: 'reply' }),
      }),
      o.env,
    )
    return [answer.status, JSON.stringify(rows).includes('first word')]
  }
  assertEquals(await timed(turn), [204, true])
  assertEquals(await timed(crypto.randomUUID()), [204, false])
})

test('a page opens on its conversation through /query, and that of anybody else only as the kernel asks', async () => {
  let o = await seeded()
  o.bound()
  let open = crypto.randomUUID()
  await storeSend(o.env, o.space, o.held, {
    id: open,
    say: 'Sort the tables.',
    request: { channel: 'chat' },
  })
  let asked = { open, updates: true, activity: true }
  let { space, ...now } = (await storeReading(
    o.env,
    o.space,
    o.held,
    asked,
  ))! as Record<string, unknown>
  assertEquals(space, o.space.eid)
  assertEquals([now.title, now.begun], ['Sort the tables.', open])
  assertEquals([!!now.root, !!now.updates, !!now.activity], [true, true, true])
  assertEquals(
    await storeReading(o.env, o.space, o.held, { open: crypto.randomUUID() }),
    undefined,
  )
  let admin = {
    ...o.held,
    person: crypto.randomUUID(),
    administrative: true as const,
  }
  let theirs = { open, everyone: true }
  assertEquals(
    readingOf(
      await storeQuery(
        o.env,
        o.space,
        admin,
        operatorReading({ ...theirs, page: true, space: o.space.eid }),
      ) as Bundle[],
    ),
    undefined,
  )
  assertEquals(
    (await storeReading(o.env, o.space, admin, theirs))?.begun,
    now.begun,
  )
})

test('a viewer searches a space through its store, and asks nothing else of it', async () => {
  let o = await seeded()
  let store = await operatorStore(o.ctx.storage)
  let task = crypto.randomUUID()
  await store.g.apply([{
    entity: { eid: task },
    task: {},
    doc: { title: 'Print the bulletin' },
  }], { trusted: true })
  o.bound()
  let viewer = { person: ADA, role: 'viewer' as const }
  let line = (space: string) => operatorSearch({ space, q: 'bulletin' })
  let found = async (who: typeof viewer | typeof o.held, space: string) =>
    foundOf(await storeQuery(o.env, o.space, who, line(space)) as Bundle[])
      .map((d) => d.title)
  assertEquals(await found(viewer, o.space.eid), ['Print the bulletin'])
  assertEquals(await found(o.held, o.space.eid), ['Print the bulletin'])
  assertEquals(await found(viewer, crypto.randomUUID()), [])
  for (let q of ['.task', line(o.space.eid) + '; .task']) {
    await assertRejects(() => storeQuery(o.env, o.space, viewer, q))
  }
  await assertRejects(() =>
    storeApply(o.env, o.space, viewer, [{
      entity: { eid: task },
      doc: { title: 'Changed' },
    }])
  )
})

// Each names what somebody else had, so a browser's own write of one is
// refused whatever headers it sets.
test('what a person brings as they come to a space is taken from the kernel alone', async () => {
  let o = await seeded()
  o.bound()
  let was = crypto.randomUUID(), asked = crypto.randomUUID()
  let store = await operatorStore(o.ctx.storage)
  await store.g.apply([{
    entity: { eid: asked },
    operator_request: { space: o.space.eid, person: was, channel: 'chat' },
    doc: { body: 'Plan the picnic' },
  }], { trusted: true })
  let whose = async () => {
    let [row] = await store.g.get([asked])
    return (row.operator_request as { person: string }).person
  }
  let handover = { act: 'handover' as const, from: was }
  let refused = await manage(
    new Request('https://yaks.app/manage/ada/operator/apply', {
      method: 'POST',
      headers: {
        cookie: await as(ADA),
        origin: 'https://yaks.app',
        'content-type': 'application/json',
        [KEPT]: '1',
      },
      body: JSON.stringify([operatorJoin(o.space.eid, handover)]),
    }),
    o.env,
  )
  assertEquals([refused.status, await whose()], [403, was])
  for (let _ of [1, 2]) {
    assertEquals(await storeJoin(o.env, o.space, o.held, handover), {})
    assertEquals(await whose(), ADA)
  }
  assertEquals(
    await storeJoin(o.env, o.space, o.held, {
      act: 'linked',
      from: crypto.randomUUID(),
      name: 'Ada',
    }),
    {},
  )
})

test('a viewer reads the Tasks page and adds a task once through the store, and writes nothing beside it', async () => {
  let o = await seeded()
  o.bound()
  let viewer = { person: ADA, role: 'viewer' as const }
  let add = taskAdd({ id: crypto.randomUUID(), title: 'Print the bulletin' })
  let write = async () =>
    addedOf(await storeApply(o.env, o.space, viewer, [add]))
  let added = await write()
  assertEquals(await write(), added)
  let ask = async (item?: string, space = o.space.eid) =>
    await storeQuery(
      o.env,
      o.space,
      viewer,
      operatorTasks({ space, item }),
    ) as Bundle[]
  assertEquals(
    tasksOf(await ask()).map((b) => b.entity.eid),
    [added.task],
  )
  let detail = detailOf(await ask(added.task))
  assertEquals(detail?.row.entity.eid, added.task)
  assertEquals(detail?.conversation?.request, added.request)
  assertEquals(detailOf(await ask(crypto.randomUUID())), null)
  assertEquals(await ask(undefined, crypto.randomUUID()), [])
  let other = taskAdd({ id: crypto.randomUUID(), title: 'Hidden' })
  for (
    let bundles of [
      [other, { entity: { eid: added.task }, doc: { title: 'Changed' } }],
      [{ ...other, doc: { title: 'Changed' } }],
    ]
  ) {
    await assertRejects(() => storeApply(o.env, o.space, viewer, bundles))
  }
  await assertRejects(() => storeQuery(o.env, o.space, viewer, '.task'))
  assertEquals(tasksOf(await ask()).length, 1)
})

test('the kernel reads a person their own work, and says what is missing', async () => {
  let o = await seeded()
  o.bound()
  let id = crypto.randomUUID()
  await storeSend(o.env, o.space, o.held, {
    id,
    say: 'Paint the barn.',
    request: { channel: 'chat' },
  })
  let read = await storeHistory(o.env, o.space, o.held, { task: id })
  assertStringIncludes(JSON.stringify(read), 'Paint the barn.')
  let gone = crypto.randomUUID()
  let error = await assertRejects(() =>
    storeHistory(o.env, o.space, o.held, { task: gone })
  ) as Error & { status: number; summary: string }
  assertEquals(error.status, 404)
  assertStringIncludes(error.summary, gone)
  // Asked without the kernel's mark, it answers nothing.
  assertEquals(
    await storeQuery(
      o.env,
      o.space,
      o.held,
      operatorHistory({ space: o.space.eid, task: id }),
    ),
    [],
  )
})

test('the kernel calls a tool in the Operator as the person, and a browser cannot', async () => {
  let o = await seeded()
  o.bound()
  let made = await storeCall(o.env, o.space, o.held, 'task_new', {
    title: 'Paint the barn',
  })
  assertStringIncludes(JSON.stringify(made), 'Paint the barn')
  let status = async (to: string, args: Record<string, unknown>) => {
    let e = await assertRejects(() =>
      storeCall(o.env, o.space, o.held, to, args)
    )
    return (e as Error & { status: number }).status
  }
  assertEquals(await status('no_such_tool', {}), 404)
  assertEquals(
    await status('operator_chat', { say: 'Hi', task: crypto.randomUUID() }),
    404,
  )
  let forged = await manage(
    new Request('https://yaks.app/manage/ada/operator/apply', {
      method: 'POST',
      headers: {
        cookie: await as(ADA),
        origin: 'https://yaks.app',
        'content-type': 'application/json',
        [KEPT]: '1',
      },
      body: JSON.stringify(
        operatorCalling({
          id: crypto.randomUUID(),
          to: 'task_new',
          args: { title: 'Forged' },
        }),
      ),
    }),
    o.env,
  )
  assertEquals(forged.status, 403)
  await forged.body?.cancel()
})

test('an Operator refuses an argument or a tool it lacks in the words that tell older code apart', async () => {
  let o = await seeded()
  o.bound()
  let no = async (to: string, args: Record<string, unknown>) =>
    await assertRejects(() => storeCall(o.env, o.space, o.held, to, args)) as
      & Error
      & { status: number }
  let argument = await no('session_spawn', { task: 'T-1', chta: 'T-2' })
  let tool = await no('no_such_tool', {})
  assertEquals([argument.status, tool.status], [400, 404])
  // The same words, for a call this code's own declarations take.
  let taken = { task: 'T-1', chat: 'T-2' }
  assertEquals(outdated('session_spawn', taken, argument.message), true)
  assertEquals(outdated('session_spawn', taken, tool.message), true)
})

test('the kernel files a support request once, settles it and removes what is theirs', async () => {
  let o = await seeded()
  o.bound()
  let ask = requestAsk(ADA, {
    id: 'r1',
    space: 'Club',
    name: 'Bo',
    replyTo: '',
    words: 'Update the hours.',
  })
  let eid = ask.entity.eid
  for (let _ of [0, 1]) await storeSupport(o.env, o.space, o.held, ask)
  let open = await storeOpen(o.env, o.space, o.held)
  assertEquals(open.map((w) => [w.eid, w.kind, w.approvers]), [
    [eid, 'decision', [ADA]],
  ])
  await assertRejects(() =>
    storeSettle(o.env, o.space, o.held, [crypto.randomUUID()], 'Done.')
  )
  let entry = crypto.randomUUID()
  await storeSend(o.env, o.space, o.held, {
    id: entry,
    say: 'I moved.',
    request: { channel: 'chat' },
  })
  for (
    let rows of [
      operatorRemove([entry]),
      operatorSettle({ ids: [eid], reason: 'Forged.' }),
    ]
  ) {
    let refused = await manage(
      new Request('https://yaks.app/manage/ada/operator/apply', {
        method: 'POST',
        headers: {
          cookie: await as(ADA),
          origin: 'https://yaks.app',
          'content-type': 'application/json',
          [KEPT]: '1',
        },
        body: JSON.stringify(rows),
      }),
      o.env,
    )
    assertEquals(refused.status, 403)
    await refused.body?.cancel()
  }
  let settled = await storeSettle(o.env, o.space, o.held, [eid], 'Done.')
  assertEquals(settled.map((w) => w.eid), [eid])
  assertEquals(await storeOpen(o.env, o.space, o.held), [])
  let removed = await storeRemove(o.env, o.space, o.held, [entry])
  assertEquals(removed.includes(entry), true)
  await assertRejects(() =>
    storeRemove(o.env, o.space, o.held, [crypto.randomUUID()])
  )
})

test('a shared skill is kept as one copy, which its next version replaces and another offer may not', async () => {
  let o = await seeded()
  o.bound()
  let copy = {
    title: 'tidy',
    description: 'Use to tidy.',
    body: 'Sweep.',
    skill: { invoke: 'both' },
    of: crypto.randomUUID(),
    version: 1,
  }
  let keep = (more: Partial<typeof copy> = {}, who = o.held) =>
    storeSkillCopy(o.env, o.space, who, { ...copy, ...more })
  let first = await keep()
  assertEquals(first.was, null)
  let next = await keep({ body: 'Sweep and mop.', version: 2 })
  assertEquals([next.eid, next.was?.body], [first.eid, 'Sweep.'])
  await assertRejects(
    () => keep({ of: crypto.randomUUID() }),
    Error,
    'already keeps a skill called tidy',
  )
  await assertRejects(() => keep({}, { ...o.held, role: 'viewer' }))
})

test('words a person said elsewhere are kept once from the kernel, and never from a browser', async () => {
  let o = await seeded()
  o.bound()
  let said = {
    agent: 'ChatGPT',
    conversation: 'c1',
    words: 'I moved to Allegan.',
  }
  let first = await storeSaid(o.env, o.space, o.held, said)
  let again = await storeSaid(o.env, o.space, o.held, said)
  assertEquals([first.fresh, again], [true, { ...first, fresh: false }])
  let refused = await manage(
    new Request('https://yaks.app/manage/ada/operator/apply', {
      method: 'POST',
      headers: {
        cookie: await as(ADA),
        origin: 'https://yaks.app',
        'content-type': 'application/json',
        [KEPT]: '1',
      },
      body: JSON.stringify([
        personSaid(o.space.eid, { ...said, words: 'Forged.' }),
      ]),
    }),
    o.env,
  )
  assertEquals(refused.status, 403)
  let store = await operatorStore(o.ctx.storage)
  let kept = await store.g.read(line`.entry&.channel.name=connector&*`)
  assertEquals(
    kept.map((b) => [
      b.entity.eid,
      (b.content as { body: string }).body,
      (b.created as { by: string }).by,
    ]),
    [[first.entry, said.words, ADA]],
  )
})

test('a task on the Tasks page shows the request behind it, the agent on it and what it released', async () => {
  let o = await seeded()
  o.bound()
  let app = crypto.randomUUID()
  let talk = { agent: 'ChatGPT', conversation: 'c1' }
  let change = (more = {}) =>
    storeCall(o.env, o.space, o.held, 'app_work_changed', {
      talk,
      change: { target: app, did: 'app_files', ...more },
      words: 'Can it have a map?',
    }) as Promise<{ task: string }>
  let ask = async (item?: string) =>
    await storeQuery(
      o.env,
      o.space,
      { person: ADA, role: 'viewer' },
      operatorTasks({ space: o.space.eid, item }),
    ) as Bundle[]
  let { task } = await change()
  let [row] = tasksOf(await ask())
  assertEquals(
    [row.entity.eid, (row.session_change as { target: string }).target],
    [task, app],
  )
  assertEquals(taskItem(row, ADA)?.title, 'Unnamed work by ChatGPT')
  let going = detailOf(await ask(task))!
  assertEquals(taskItem(going.row, ADA)?.title, 'Unnamed work by ChatGPT')
  assertEquals(going.requests, ['Can it have a map?'])
  assertEquals(going.agents!.map((a) => [a.agent, a.now]), [['ChatGPT', true]])
  let release = { commit: 'b'.repeat(40), message: 'Add a map' }
  await change({ did: 'app_deploy', release })
  let done = detailOf(await ask(task))!
  assertEquals(done.releases, ['Add a map'])
  assertEquals(done.agents!.map((a) => a.now), [false])
})

test("a space's workers reach its Operator's runs and rows at the kernel's word alone", async () => {
  let o = await seeded()
  let store = await operatorStore(o.ctx.storage)
  let eid = crypto.randomUUID()
  await store.g.apply([{ entity: { eid }, doc: { title: 'Kept' } }])
  let q = encodeURIComponent(line`.entity.eid=${eid}&*`)
  let ask = async (path: string, kernel: boolean, body?: unknown) => {
    let r = await o.object.fetch(
      new Request(`https://builder${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          'x-space-eid': o.space.eid,
          ...kernel ? { 'x-yak-kernel': '1' } : {},
        },
        ...body ? { body: JSON.stringify(body) } : {},
      }),
    )
    let said = await r.text()
    return { ok: r.ok, said }
  }
  let claim = { owner: crypto.randomUUID(), handlers: ['mail_post'] }
  let rows = await ask(`/query?q=${q}`, true)
  assertEquals(JSON.parse(rows.said)[0].doc.title, 'Kept')
  assertEquals(await ask('/effects/claim', true, claim), {
    ok: true,
    said: '[]',
  })
  assertEquals((await ask(`/query?q=${q}`, false)).ok, false)
  assertEquals((await ask('/effects/claim', false, claim)).ok, false)
})

test("an Operator's letter is sent by yak-letters from its space, once", async () => {
  let o = await seeded()
  Object.assign(o.ctx, { id: { name: o.space.eid } })
  o.bound()
  let sent: { to: unknown; from: unknown }[] = []
  o.env.MAIL = {
    send: (letter: { to: unknown; from: unknown }) => {
      sent.push(letter)
      return Promise.resolve({ messageId: `sent-${sent.length}` })
    },
  } as unknown as Env['MAIL']
  let rings = 0, letters = o.env.LETTERS!
  o.env.LETTERS = {
    fetch: (request: Request) => (rings++, letters.fetch(request)),
  } as unknown as Env['LETTERS']
  let graph = async (asked: unknown) => {
    let r = await o.object.fetch(
      new Request(`https://builder${GRAPH}`, {
        method: 'POST',
        headers: { 'x-yak-kernel': '1', 'x-space-eid': o.space.eid },
        body: JSON.stringify(asked),
      }),
    )
    let said = await r.text()
    assertEquals(r.status, 200, said)
    return JSON.parse(said) as Bundle[]
  }
  let eid = crypto.randomUUID()
  await graph({
    by: ADA,
    bundles: await letterRows(o.env, o.space, {
      eid,
      to: 'bea@example.com',
      title: 'Potluck',
      body: 'Friday at six.',
    }),
  })
  let row: Bundle | undefined
  await until(async () => {
    ;[row] = await graph({ q: line`.entity.eid=${eid}&*` })
    return row?.delivered || row?.bounced
  }, { label: 'the letter settled' })
  while (o.ctx.pending.size) await Promise.all(o.ctx.pending)
  assertEquals(row?.bounced, undefined)
  assertEquals([sent.length, rings > 0], [1, true])
  assertStringIncludes(JSON.stringify(sent[0].to), 'bea@example.com')
})
