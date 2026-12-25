/// <reference lib="deno.ns" />
// What only the Worker's wiring decides for a space's Operator's object
// (build.ts): which of its bindings runs a space's steps and sends its letters.
// Its other decisions are tested in @yaks/operator.
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { Builder } from './build.ts'
import { type Held } from './build-door.ts'
import { directory } from './directory.ts'
import * as dirPart from './directory.ts'
import type { Env } from './env.ts'
import { ai, modelPage, preparedPlatform, state, type Turn } from './testing.ts'
import { test, until } from '@yaks/testing'
import { line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { GRAPH } from './operator-graph.ts'
import { letterRows } from './operator-channels.ts'
import modelWorker, { Room as ModelRoom } from './model/index.ts'
import { SpaceSteps } from './index.ts'
import { exports as loopback } from 'cloudflare:workers'
import { evaluate } from '../../packages/code-mode/testing.ts'
import { compiler } from '../../packages/esbuild/testing.ts'
import type { spaceDoor } from './relay-door.ts'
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

// The space is switched between two incarnations of its object, as a deploy
// switches it.
test('a conversation begun in the object goes on in yak-model once its space is switched', async () => {
  let o = await seeded([
    { text: 'One.' },
    { calls: [{ name: 'code_mode', arguments: { script: 'return 6 * 7' } }] },
    { text: 'Two.' },
  ], { ESBUILD: compiler() })
  Object.assign(o.ctx, { id: { name: o.space.eid } })
  // The kernel's own bindings run a script: its loader, and the entrypoints a
  // script's Worker is lent.
  Object.assign(loopback, {
    ScriptOutbound: () => ({}),
    ScriptTail: () => ({}),
  })
  o.env.LOADER = {
    load: ({ modules }) => ({
      getDurableObjectClass: () => undefined,
      getEntrypoint: () => ({
        run: (bridge) =>
          Object.assign(
            evaluate(
              modules,
              bridge as Parameters<typeof evaluate>[1],
              new AbortController().signal,
            ),
            { [Symbol.dispose]: () => {} },
          ),
      }),
    }),
  }
  let object = o.object
  o.env.BUILDER = {
    idFromName: (name) => name,
    get: () => ({ fetch: (req: Request) => object.fetch(req) }),
  }
  let relay = new SpaceSteps(
    {} as never,
    o.env as never,
  ) as unknown as ReturnType<typeof spaceDoor>
  let relayed: string[] = []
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
  let read = async (q: string) => {
    let r = await object.fetch(
      new Request(`https://builder${GRAPH}`, {
        method: 'POST',
        headers: { 'x-yak-kernel': '1', 'x-space-eid': o.space.eid },
        body: JSON.stringify({ q }),
      }),
    )
    let said = await r.text()
    assertEquals(r.status, 200, said)
    return JSON.parse(said) as Bundle[]
  }
  let replies = () => read('.output&.content&.entry&*&.order=entry.seq')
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
    do while (o.ctx.pending.size) await Promise.all(o.ctx.pending)
    while (await worked())
    assertEquals((await replies()).length, count)
  }
  // Left only what nobody waits on, the object keeps the conversation, though
  // yak-model asks for its steps too.
  o.env.OPERATOR_QUIET_SPACES = o.space.eid
  await say('first words', 1)
  assertEquals([...new Set(relayed)].sort(), ['operator_named', 'tally_days'])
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
  let ran = await read('.result&*')
  assertEquals(
    ran.map((b) => {
      let { value } = b.result as {
        value: { structuredContent: { value: unknown; error?: string } }
      }
      let { value: answer, error } = value.structuredContent
      return error ?? answer
    }),
    [42],
  )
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
