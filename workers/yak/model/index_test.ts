// A space's Operator, yak-model and the kernel's `SpaceSteps`, each reached only
// as its binding reaches it: whole turns claimed in a room and run by the relay.
import { AsyncLocalStorage } from 'node:async_hooks'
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
