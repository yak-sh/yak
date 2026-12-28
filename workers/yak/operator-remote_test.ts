// Whole turns run outside the Operator's store: every run is claimed over the
// store's door and given a store, a graph and an Operator of its own, as where
// workers run them.
import { type Claim, claimed, type Handlers } from '@yaks/effects'
import { remote, worker } from '@yaks/effects/work'
import type { Bundle, Comp } from '@yaks/graph'
import { MEMORY_OWNERS } from '@yaks/operator/operator-memory'
import { OWNERS } from '@yaks/operator/operator-owner'
import { receive } from '@yaks/operator/operator-receive'
import { operatorOver } from '@yaks/operator/operator-remote'
import { SUMMARIES } from '@yaks/operator/operator-summary-move'
import { workerDoor } from '@yaks/operator/operator-worker-door'
import { ORACLES } from '@yaks/operator/oracle-move'
import { equal, ok, test } from '@yaks/testing'
import { preparedPlatform as platform } from './testing.ts'
import { handleChannels } from './channels-host.ts'
import { memoryPlan } from './operator-store.ts'
import { operatorMemory, operatorModel } from '@yaks/operator/testing'
import { operating } from './operator-lent.ts'

let kept = new Map(
  [OWNERS, SUMMARIES, ORACLES, MEMORY_OWNERS].map((k) => [k, 'done']),
)
let marks = {
  get: (k: string) => kept.get(k),
  set: (k: string, v: string) => void kept.set(k, v),
  del: (k: string) => void kept.delete(k),
  under: (p: string) => [...kept].filter(([k]) => k.startsWith(p)),
}
let base = { ...operatorMemory(undefined, { owes: 'declared' }), marks }
let trips = 0, since = 0
let go = async (path: string, init?: RequestInit) => {
  trips++
  try {
    return await workerDoor(base, new Request(`http://store${path}`, init)) ??
      new Response(null, { status: 404 })
  } catch (e) {
    let { name, message } = e as Error
    return Response.json({ ...e as Error, error: name, message }, {
      status: name == 'Stale' ? 409 : 400,
    })
  }
}

let p = platform('operator-remote')
let person = crypto.randomUUID()
let space = await p.dir.mint(person, 'remote-home', 'Home', {
  'x-yak-person': person,
  'x-yak-role': 'owner',
})
let asks = 0
// The trips each turn made to its store before its first model request.
let spent: number[] = []
let model = operatorModel((req) => {
  if (asks % 2 == 0) spent.push(trips - since)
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
let failed: unknown[] = []
let plan = await memoryPlan()
let work: Promise<unknown>[] = []
let ahead = false
let made = async (claim: Claim) => {
  let store = await operatorOver(plan, go, {
    claim,
    space,
    keep: (w) => void work.push(w),
    report: (e) => void failed.push(e),
  })
  let operator = operating(store, p.env, {
    ...model,
    directory: () => p.dir,
    ...ahead
      ? { leased: store.ahead.leased, current: store.ahead.current }
      : {},
    holding: {
      me: claim.token,
      gone: async (holder) => !await claimed(store.g, holder, Date.now()),
    },
  })
  handleChannels(operator, p.env)
  return store
}
let coded = (store: Awaited<ReturnType<typeof made>>) =>
  store.fx.slots().filter((s) => s.run && s.effect)
let names = coded(await made({ run: crypto.randomUUID(), token: 'none' }))
  .map((s) => s.id)
let handlers: Handlers = Object.fromEntries(names.map((name) => [
  name,
  async (event, _tx, _write, attempt) => {
    let store = await made(attempt!.claim!)
    let { run } = coded(store).find((s) => s.id == name)!
    if (ahead) await store.ahead.begin(name, event)
    await run!(
      event,
      store.g.outside,
      (rows) => store.g.apply(rows, { trusted: true }),
      attempt,
    )
    if (ahead) store.ahead.end()
  },
]))
// The first two turns ask for each read; the rest have theirs read ahead.
for (let turn of [1, 2, 3, 4]) {
  ahead = turn > 2
  since = trips
  await receive(base, { space, person, channel: 'chat' }, `Find files ${turn}`)
  let hired = worker(remote(go), handlers, {
    report: (error, { handler }) => void failed.push([handler, String(error)]),
  })
  while (await hired.work());
  await Promise.all(work)
}
let lines = await base.g.read('.entry&*&.order=entry.seq') as Bundle[]

test('turns run over the door, each run with an Operator of its own, finish as in the store', () => {
  equal(failed, [])
  // A model request, its call, and one more once the call has its result.
  equal(asks, 8)
  equal(
    lines.filter((b) => b.output && b.content)
      .map((b) => (b.content as Comp).body),
    ['Done.', 'Done.', 'Done.', 'Done.'],
  )
  equal(lines.filter((b) => b.interrupted).length, 0)
})

test('a turn whose reads were made ahead asks its model after fewer trips to its store', () => {
  ok(spent[3] < spent[1] / 2, `${spent[3]} of ${spent[1]}`)
})
