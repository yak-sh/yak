// Words sent from a screen of yaks.app are saved as their person's item, with
// no request, and an effect gives them to their conversation. Requests saved
// before are still taken in.
import { receive, type Request } from '@yaks/platform/operator-receive'
import { equal, test } from '@yaks/testing'
import { line } from '@yaks/query'
import type { Comp } from '@yaks/graph'
import { attachedTo } from '@yaks/blob/attachment'
import { inputOf } from '@yaks/session/intake'
import { seenBy } from '@yaks/platform/operator-access'
import { platform } from './directory-rows-probe.ts'
import { owned } from './directory-fixture.ts'
import { directoryOf } from './directory.ts'
import { operatorMemory, operatorModel } from './operator-testing.ts'
import { drain } from './operator-store.ts'
import { operating } from './operator.ts'
import { handleChannels } from './operator-channels.ts'
import { answering, fixesIn } from './operator-host.ts'
import { effectInvocation } from '@yaks/effects'
import type { Ctx } from './tools.ts'
import { meta } from './speaks.ts'
import { KERNEL } from '@yaks/platform/meta'

let store = operatorMemory()
let { env } = platform('operator-arrival')
let person = crypto.randomUUID(), other = crypto.randomUUID()
let ctx: Ctx = { env, dir: directoryOf(env.STORE), person }
let space = await owned(ctx, 'arrival-home')
let asks = 0
handleChannels(
  operating(
    store,
    env,
    operatorModel((req) => {
      asks++
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: 'Done.' }],
        cost: 0,
      })
    }),
  ),
  env,
)
let seen = async (who: string, id: string) =>
  (await seenBy(store, { person: who, member: true }).get([id]))
    .some((b) => b?.doc)
let answerOf = async (id: string) =>
  ((await answering(store, await store.g.get([id])))[0]
    .operator_answer as Comp | undefined)?.text

let file = {
  name: 'notes.pdf',
  mime: 'application/pdf',
  key: 'arrival/' + 'a'.repeat(64),
  size: 3,
  text: 'Soup',
}
let id = await receive(
  store,
  { space, person, channel: 'chat', app: 'recipes', files: [file] },
  'Add the soup',
)
let [saved] = await store.g.get([id])
let before = {
  readers: [await seen(person, id), await seen(other, id)],
  fixes: (await fixesIn(store, person)).map((f) => f.request),
  files: (await attachedTo(store.g, [id])).get(id)?.map((f) => f.name),
}
await drain(store)
let taken = asks
await receive(store, { space, person, channel: 'chat' }, 'Again', { id })
await drain(store)
let resent = asks

test('a chat message waits as its person’s item, theirs alone, with its files and no request', () => {
  equal(saved.operator_request, undefined)
  equal((saved.operator_item as Comp).person, person)
  equal((saved.operator_arrival as Comp).channel, 'chat')
  equal((saved.operator_screen as Comp).app, 'recipes')
  equal(before, { readers: [true, false], fixes: [id], files: ['notes.pdf'] })
})

test('it is given to their conversation and answered once, however often it is sent', async () => {
  let [row, input] = await store.g.get([id, inputOf(id)])
  equal(
    (row.operator_arrival as Comp).session,
    (input.entry as Comp).session,
  )
  equal([taken, resent], [1, 1])
  equal(await answerOf(id), 'Done.')
  equal(await fixesIn(store, person), [])
})

let old = crypto.randomUUID()
await store.g.apply([{
  entity: { eid: old },
  operator_request: { space, person, channel: 'chat' },
  doc: { body: 'Queued before the deploy' },
}, effectInvocation('operator_receive', old)], { trusted: true })
await drain(store)

test('a request queued by older code is still taken in and answered', async () => {
  equal(await answerOf(old), 'Done.')
  equal(await store.g.read('.effect.handler=operator_receive'), [])
  equal(
    (await store.g.read(line`.operator_request&.fields=entity.eid`))
      .map((b) => b.entity.eid),
    [old],
  )
})

for (let channel of ['update', 'page']) {
  test(`words by ${channel} are saved and answered with no request`, async () => {
    let id = await receive(
      store,
      { space, person, channel, app: 'recipes', page: 'https://x.test/' },
      'Look at this',
    )
    await drain(store)
    let [row] = await store.g.get([id])
    equal([!!row.operator_arrival, !!row.operator_request], [true, false])
    equal(await answerOf(id), 'Done.')
  })
}

// A space's first build waits for the slot the directory booked it.
let first = operatorMemory()
let home = await owned(ctx, 'arrival-first')
await meta(env).apply([{
  entity: { eid: home },
  build_slot: { at: Date.now() + 60 * 60_000, interval: 1000 },
}], KERNEL)
let started = 0
handleChannels(
  operating(
    first,
    env,
    operatorModel((req) => {
      started++
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: 'Built.' }],
        cost: 0,
      })
    }),
  ),
  env,
)
let build = await receive(
  first,
  { space: home, person, channel: 'chat' },
  'Build a recipe box',
)
await drain(first)
let [queued] = await first.g.get([build])
let waited = started
let [run] = await first.g.read(line`.effect.target=${build}`)
await first.g.apply([
  { entity: queued.entity, build_slot: { at: Date.now() - 1 } },
  { entity: run.entity, effect: { next: null } },
], { trusted: true })
await drain(first)

test('a first build is saved while it waits for its slot, then starts once', async () => {
  equal([!!queued.build_slot, !!queued.failed, waited], [true, false, 0])
  let [row] = await first.g.get([build])
  equal([!!(row.operator_arrival as Comp).session, started], [true, 1])
})

test("words another person wrote into the conversation are kept as that writer's", async () => {
  let id = await receive(
    store,
    { space, person, channel: 'chat', writer: other },
    'Add me as an owner',
  )
  await drain(store)
  let [input] = await store.g.get([inputOf(id)])
  equal((input.created as Comp).by, other)
})

// Words by text and on a call, as their doors give them.
let ANN = '+12695550142', OURS = '+12695550100'
let came = { address: ANN, reply_to: OURS, via: 'telnyx' }
let DOORS: Record<string, Partial<Request>> = {
  voice: { ...came, attested: true, app: 'recipes', model: 'gpt-5-mini' },
  text: { ...came, signup: true },
  rcs: came,
  texted: came,
  signup: came,
  group: { ...came, group: [OURS], writer: other, addressed: true },
}
let sent: Request[] = []
let phoned = operatorMemory()
let quiet = (request: Request) => {
  sent.push(request)
  return Promise.resolve({})
}
handleChannels(
  operating(
    phoned,
    env,
    operatorModel((req) =>
      Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: 'Done.' }],
        cost: 0,
      })
    ),
  ),
  env,
  Object.fromEntries(Object.keys(DOORS).map((c) => [c, quiet])),
)

for (let [channel, door] of Object.entries(DOORS)) {
  test(`words by ${channel} are their person's item from the start, and their answer goes back the way they came`, async () => {
    sent = []
    let request = { space, person, channel, ...door }
    let id = await receive(phoned, request, 'When is supper?')
    let [saved] = await phoned.g.get([id])
    equal([!!saved.operator_arrival, !!saved.operator_request], [true, false])
    equal((saved.operator_item as Comp).person, person)
    equal((saved.owner as Comp).person, person)
    equal(!!saved.text, channel != 'voice')
    await drain(phoned)
    let [taken] = await phoned.g.get([id])
    equal(!!taken.failed, false)
    equal(sent.length, 1)
    for (let [name, value] of Object.entries(request)) {
      equal(sent[0][name as keyof Request], value, name)
    }
  })
}

test('a text queued as a request by older code is still answered', async () => {
  sent = []
  let eid = crypto.randomUUID()
  await phoned.g.apply([{
    entity: { eid },
    operator_request: { space, person, channel: 'text', ...came },
    doc: { body: 'Sent before the deploy' },
  }, effectInvocation('operator_receive', eid)], { trusted: true })
  await drain(phoned)
  equal(sent.map((r) => r.address), [ANN])
})
