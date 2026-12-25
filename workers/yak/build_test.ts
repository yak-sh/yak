/// <reference lib="deno.ns" />
// A space's Operator's object (build.ts), on the stand-in: its doors, its
// wake and its wipe, and the old builder door that forwards a line into the
// person's conversation.
import { operatorReading, type Reading } from '@yaks/operator/operator-reading'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { Builder } from './build.ts'
import { type Held } from './build-door.ts'
import { WAKE, WARM } from '@yaks/store/door'
import { directory } from './directory.ts'
import * as dirPart from './directory.ts'
import type { Env } from './env.ts'
import { ai, modelPage, preparedPlatform, state, type Turn } from './testing.ts'
import { clock, test, until } from '@yaks/testing'
import { line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { GRAPH } from './operator-graph.ts'
import { letterRows } from './operator-channels.ts'
import modelWorker, { Room as ModelRoom } from './model/index.ts'
import { spaceDoor } from './relay-door.ts'
import { roomsOf } from './staff-probe.ts'

let SECRET = 'a probe secret'
let ADA = 'a0000000-0000-4000-8000-0000000000ad'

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
