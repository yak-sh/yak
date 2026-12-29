// A space's Operator, yak-model and the kernel's `SpaceSteps`, each reached only
// as its binding reaches it: whole turns claimed in a room and run by the relay.
import { AsyncLocalStorage } from 'node:async_hooks'
import { assert, assertEquals } from '@std/assert'
import { exports as loopback } from 'cloudflare:workers'
import { GRAPH } from '@yaks/operator/operator-graph'
import { evaluate } from '../../../packages/code-mode/testing.ts'
import { compiler } from '../../../packages/esbuild/testing.ts'
import { Builder } from '../build.ts'
import { spaceDoor } from '../relay-door.ts'
import { agentEnv } from '../facets/script-worker.ts'
import { ai, state } from '../testing.ts'
import type { Bundle, Comp } from '@yaks/graph'
import type { Live } from '@yaks/operator/operator-live-door'
import { MEMORY_OWNERS } from '@yaks/operator/operator-memory'
import { OWNERS } from '@yaks/operator/operator-owner'
import { receive } from '@yaks/operator/operator-receive'
import { SUMMARIES } from '@yaks/operator/operator-summary-move'
import { workerDoor } from '@yaks/operator/operator-worker-door'
import { ORACLES } from '@yaks/operator/oracle-move'
import { equal, ok, test } from '@yaks/testing'
import { background } from '@yaks/workerd/defects'
import { preparedPlatform as platform } from '../testing.ts'
import type { Env } from '../env.ts'
import { hostedOperatorMemory } from '../testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { spaceRelay } from '../space-relay.ts'
import { roomsOf } from '../../../packages/durable-object/host_testing.ts'
import worker, { Room } from './index.ts'

let operatorMemory = await hostedOperatorMemory()
let p = platform('yak-model')
let person = crypto.randomUUID()
let space = await p.dir.mint(person, 'model-home', 'Home', {
  'x-yak-person': person,
  'x-yak-role': 'owner',
})
let kept = new Map(
  [OWNERS, SUMMARIES, ORACLES, MEMORY_OWNERS].map((k) => [k, 'done']),
)
let base = {
  ...operatorMemory(undefined, { owes: 'declared' }),
  marks: {
    get: (k: string) => kept.get(k),
    set: (k: string, v: string) => void kept.set(k, v),
    del: (k: string) => void kept.delete(k),
    under: (p: string) => [...kept].filter(([k]) => k.startsWith(p)),
  },
}
let told: string[] = []
let live: Live = {
  tell: (session) => void told.push(session),
  typing: () => {},
  hearing: () => {},
  stepped: () => {},
  browsers: {
    lenders: () => [],
    lends: () => false,
    ask: () => Promise.reject(new Error('nobody lends a browser')),
  },
}

// The Operator's object, which answers the kernel for its own space alone.
let strangers = 0
let object = {
  fetch: async (request: Request) => {
    if (
      request.headers.get('x-yak-kernel') != '1' ||
      request.headers.get('x-space-eid') != space
    ) {
      strangers++
      return new Response(null, { status: 403 })
    }
    try {
      return await workerDoor(base, request, live) ??
        new Response(null, { status: 404 })
    } catch (e) {
      let { name, message } = e as Error
      return Response.json({ ...e as Error, error: name, message }, {
        status: name == 'Stale' ? 409 : 400,
      })
    }
  },
}
p.env.BUILDER = {
  idFromName: (name: string) => name,
  get: () => object,
} as unknown as Env['BUILDER']

let asks = 0
// Work each run leaves going, counted by run since several go at once, and how
// much of its own was unfinished as it answered.
let runs = new AsyncLocalStorage<{ left: number; asked: boolean }>()
let unfinished: number[] = []
let model = operatorModel((req) => {
  let run = runs.getStore()!
  run.asked = true
  run.left++
  background(
    new Promise<void>((done) => setTimeout(done, 300))
      .then(() => void run.left--),
  )
  return Promise.resolve({
    id: crypto.randomUUID(),
    model: req.model,
    items: ++asks % 2
      ? [{
        kind: 'call',
        id: crypto.randomUUID(),
        name: 'tool_load',
        args: '{"names":["app_files"]}',
      }]
      : [{ kind: 'assistant', text: 'Done.' }],
    cost: 0.001,
  })
})
let relay = spaceRelay(p.env, { ...model, directory: () => p.dir })
let bound = {
  STORE: p.env.STORE,
  BUILDER: p.env.BUILDER,
  ERRORS: p.env.ERRORS,
  STEPS: {
    effectFor: async (...said: Parameters<typeof relay.effectFor>) => {
      let run = { left: 0, asked: false }
      let answer = await runs.run(run, () => relay.effectFor(...said))
      if (run.asked) unfinished.push(run.left)
      return answer
    },
  },
} as unknown as Parameters<typeof worker.fetch>[1]
let { ROOMS, worked } = roomsOf((ctx) => new Room(ctx, bound))
Object.assign(bound, { ROOMS })
let ring = () =>
  worker.fetch(
    new Request('https://yak-model/', {
      method: 'POST',
      body: JSON.stringify({ kind: 'space', name: space }),
    }),
    bound,
    { waitUntil: () => {} },
  )
for (let turn of [1, 2]) {
  await receive(base, { space, person, channel: 'chat' }, `Find files ${turn}`)
  await ring()
  await worked()
}
let lines = await base.g.read('.entry&*&.order=entry.seq') as Bundle[]
let owed = await base.g.read('.effect&*') as Bundle[]

test("yak-model runs a space's turns through the kernel, and its pages are told", () => {
  equal(
    lines.filter((b) => b.output && b.content)
      .map((b) => (b.content as Comp).body),
    ['Done.', 'Done.'],
  )
  equal(asks, 4)
  equal(lines.filter((b) => b.interrupted || b.exception).length, 0)
  equal(
    owed.map((b) => b.effect as Comp).filter((e) => e.error)
      .map((e) => [e.handler, e.error]),
    [],
  )
  ok(told.length > 0, 'a page is told of a step')
  equal(strangers, 0)
})

test('a run is answered once the work it left going is done', () => {
  ok(unfinished.length > 0, 'steps ran')
  equal(unfinished.filter(Boolean), [])
})

// A space's Operator's store, asked as the kernel asks it.
let asking = (object: Builder, eid: string) => async (asked: unknown) => {
  let r = await object.fetch(
    new Request(`https://builder${GRAPH}`, {
      method: 'POST',
      headers: { 'x-yak-kernel': '1', 'x-space-eid': eid },
      body: JSON.stringify(asked),
    }),
  )
  let said = await r.text()
  assertEquals(r.status, 200, said)
  return JSON.parse(said) as Bundle[]
}
let switched = await p.dir.mint(person, 'model-switched', 'Switched', {
  'x-yak-person': person,
  'x-yak-role': 'owner',
})

// The space is switched between two incarnations of its object, as a deploy
// switches it. The object is this case's own, over the kernel's bindings.
test('a conversation begun in the object goes on in yak-model once its space is switched', async () => {
  let eid = switched
  let env: Env = {
    ...p.env,
    AI: ai([
      { text: 'One.' },
      { calls: [{ name: 'code_mode', arguments: { script: 'return 6 * 7' } }] },
      { text: 'Two.' },
    ]) as Env['AI'],
    ESBUILD: compiler(),
    // What runs a script: its loader, and the entrypoints a
    // script's Worker is lent.
    LOADER: {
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
    },
  }
  Object.assign(loopback, {
    ScriptOutbound: () => ({}),
    ScriptTail: () => ({}),
  })
  let ctx = Object.assign(state(), { id: { name: eid } })
  let object = new Builder(ctx, env)
  env.BUILDER = {
    idFromName: (name) => name,
    get: () => ({ fetch: (req: Request) => object.fetch(req) }),
  }
  // What the kernel's `SpaceSteps` entrypoint answers with.
  let relay = spaceDoor(agentEnv(env))
  let relayed: string[] = []
  let bound = {
    STORE: env.STORE,
    BUILDER: env.BUILDER,
    ERRORS: env.ERRORS,
    STEPS: {
      effectFor: (...said: Parameters<typeof relay.effectFor>) => {
        relayed.push(said[1])
        return relay.effectFor(...said)
      },
    },
  } as unknown as Parameters<typeof worker.fetch>[1]
  let { ROOMS, worked } = roomsOf((room) => new Room(room, bound))
  Object.assign(bound, { ROOMS })
  env.SPACE_STEPS = {
    fetch: (request: Request) =>
      worker.fetch(request, bound, { waitUntil: () => {} }),
  } as unknown as Env['SPACE_STEPS']
  let read = (q: string) => asking(object, eid)({ q })
  let replies = () => read('.output&.content&.entry&*&.order=entry.seq')
  let say = async (words: string, count: number) => {
    let r = await object.fetch(
      new Request('https://builder/operator/receive', {
        method: 'POST',
        headers: {
          'x-space-eid': eid,
          'x-yak-kernel': '1',
          'x-yak-person': person,
        },
        body: JSON.stringify({ say: words, request: { channel: 'web' } }),
      }),
    )
    await r.body?.cancel()
    assertEquals(r.status, 202)
    await object.alarm()
    do while (ctx.pending.size) await Promise.all(ctx.pending)
    while (await worked())
    assertEquals((await replies()).length, count)
  }
  // Left only what nobody waits on, the object keeps the conversation, though
  // yak-model asks for its steps too.
  await say('first words', 1)
  assertEquals([...new Set(relayed)].sort(), ['operator_named', 'tally_days'])
  env.OPERATOR_STEPS_SPACES = eid
  object = new Builder(ctx, env)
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
