import { receive } from '@yaks/operator/operator-receive'
import { line } from '@yaks/query'
import { short } from '@yaks/id'
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import type { Item, Request } from '@yaks/model'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { wakeCall } from '@yaks/operator/testing-conversations'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { fire } from '@yaks/operator/operator-hearing'
import { giving } from './channels-host.ts'
import { rootOf } from '@yaks/operator/operator-root'
import { drain } from '@yaks/operator/operator-drain'
import { present } from './whereabouts.ts'

let operatorService = await hostedOperatorService()

// A person asks their Operator to come back to something: it sets a wake-up
// in its own store, a wake set for them (@yaks/wake `wake.for`), the store's
// alarm fires it, and the firing is a turn in their conversation whose answer
// reaches their Updates (T-145054, T-164109).
let { env } = platform('operator-wakes')
let dir = directoryOf(env.STORE)
let person = crypto.randomUUID(), eid = crypto.randomUUID()
let owner = { 'x-yak-person': person, 'x-yak-role': 'owner' }
await dir.apply({
  entities: [
    { entity: { eid: person }, person: {}, doc: { title: 'Jeff Peterson' } },
    { entity: { eid }, space: { slug: 'jeff', store: 'jeff' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space: eid, role: 'owner' },
    },
  ],
}, owner)
let held = { person, role: 'owner' as const, space: eid }

let reply = (text: string): Item[] => [{ kind: 'assistant', text }]
let call = (name: string, args: unknown): Item[] => [{
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
}]
let asked: Request[] = []
let results: string[] = []
// The person's words name the tool call the model makes for them.
let script: Record<string, [string, unknown]> = {
  'Remind me in ten minutes to call Mom': ['wake_new', {
    note: 'Remind them to call Mom.',
    at: '10m',
  }],
  'Check my mail every morning': ['wake_new', {
    note: 'Read their mail and tell them what needs them.',
    every: '0 9 * * * America/Detroit',
  }],
  'What wake-ups do I have?': ['wake_list', {}],
}
let service = operatorService(
  env,
  held,
  operatorModel((req) => {
    asked.push(req)
    let last = req.items.at(-1)
    let said = req.items.findLast((i) => i.kind == 'user')
    let words = said?.kind == 'user' ? said.text : ''
    let planned = Object.entries(script).find(([w]) => words.includes(w))?.[1]
    let cancel = words.match(/Cancel (\S+)/)?.[1]
    let items = last?.kind == 'result'
      ? (results.push(last.output), reply('Done.'))
      : words.includes('Remind them to call Mom.')
      ? call('notification_send', {
        subject: 'Reminder: call Mom',
        text: 'Time to call Mom.',
      })
      : cancel
      ? call('wake_cancel', { wake: cancel })
      : planned
      ? call(...planned)
      : reply('Hello.')
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items,
      cost: 0.001,
    })
  }),
)
env.BUILDER = service.binding
let { store } = service
// On the Operator's page as it answers what they ask, so its answers are not
// news; what a run tells them is (whereabouts.ts).
await present(env, { person, channel: 'operator', place: eid, state: 'here' })
let ask = async (say: string) => {
  await receive(store, { space: eid, person, channel: 'chat' }, say)
  await service.drain()
}

await ask('Remind me in ten minutes to call Mom')
let [set] = await store.g.read(line`.wake.for=${person}&*`)
let wake = set.wake as { at: string }
let inTen = Date.parse(wake.at) - Date.now()

// Ten minutes on: the row is due, and the store's alarm drains it.
let next = await drain(store)
let early = (await store.g.read('.channel.name=wake&.intake&*')).length
await store.g.apply([{
  entity: set.entity,
  wake: { at: new Date().toISOString() },
}], {
  trusted: true,
})
await service.drain()
let [request] = await store.g.read('.channel.name=wake&.intake&*')
let [notice] = await store.g.read(line`.notification.to=${person}&*`)
let [fired] = await store.g.get([set.entity.eid])
// A second driver, or a replay, gives the same firing again to no effect.
await fire(
  giving(service.operator, env),
  fired,
  'wake',
  (fired.fired as { at: string }).at,
)
await service.drain()
let again = (await store.g.read('.channel.name=wake&.intake&*')).length

await ask('Check my mail every morning')
await ask('What wake-ups do I have?')
let told = results.at(-1)!
let listed = await wakeCall(store, person, rootOf(eid, person), 'wake_list')
let [daily] = await store.g.read(line`.wake.for=${person} .wake.every`)
await ask(`Cancel ${short(daily.entity.eid)}`)
let gone = await store.g.get([daily.entity.eid])

test('wake_new keeps a one-shot in ten minutes, as the person, and the alarm comes back for it', () => {
  assertEquals(Math.abs(inTen - 10 * 60_000) < 5000, true)
  assertEquals(set.wake, {
    at: wake.at,
    for: person,
    note: 'Remind them to call Mom.',
    // The conversation that set it, which it wakes (T-2356).
    target: rootOf(eid, person),
  })
  assertEquals(early, 0)
  assertEquals(next, Date.parse(wake.at))
})

test("a firing is the wake-up's words in the person's conversation, and it tells them in their Updates", () => {
  assertEquals((request.intake as { item: string }).item, set.entity.eid)
  assertEquals(
    (request.entry as { session: string }).session,
    rootOf(eid, person),
  )
  let framed = asked.find((r) =>
    JSON.stringify(r.items).includes(
      `Your wake-up ${short(set.entity.eid)} fired`,
    )
  )
  assertEquals(!!framed, true)
  assertEquals((notice.doc as { body: string }).body, 'Time to call Mom.')
  assertEquals((fired.wake as { at?: string }).at, undefined)
  assertEquals(again, 1)
})

test('wake_list shows a cadence and its next time, and wake_cancel ends it', () => {
  let row = listed.find((b) => b.entity.eid == daily.entity.eid)!
  let shown = row.wake as { every: string; at: string; note: string }
  assertStringIncludes(told, daily.entity.eid)
  assertEquals(shown.every, '0 9 * * * America/Detroit')
  assertStringIncludes(shown.note, 'Read their mail')
  assertEquals(
    new Date(shown.at).toLocaleString('en-US', {
      timeZone: 'America/Detroit',
      hour: 'numeric',
      minute: '2-digit',
    }),
    '9:00 AM',
  )
  assertEquals(gone.filter((b) => b && !b.tombstone).length, 0)
})

let revoked = crypto.randomUUID(), seat = crypto.randomUUID()
await dir.apply({
  entities: [
    { entity: { eid: revoked }, person: {} },
    {
      entity: { eid: seat },
      member: { person: revoked, space: eid, role: 'editor' },
    },
  ],
}, owner)
let turns = 0
let removed = operatorService(
  env,
  { person: revoked, space: eid, role: 'editor' },
  operatorModel((req) => {
    turns++
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: reply('Done.'),
    })
  }),
)
let alarm = crypto.randomUUID()
await removed.store.g.apply([
  {
    entity: { eid: crypto.randomUUID() },
    operator_session: { person: revoked, space: eid },
    session: {},
  },
  {
    entity: { eid: alarm },
    wake: {
      for: revoked,
      at: new Date(0).toISOString(),
      every: '1h',
      brief: 'Read the apps',
      note: 'Check again',
    },
  },
], { trusted: true })
await dir.apply(
  { entities: [{ entity: { eid: seat }, $delete: true }] },
  owner,
)
await removed.drain()
let [cancelled] = await removed.store.g.get([alarm])
test('removing a member cancels their helper wake before any model turn or occurrence', async () => {
  assertEquals(turns, 0)
  assertEquals(!!cancelled?.wake, false)
  assertEquals(await removed.store.g.read('.occurrence'), [])
  assertEquals(await removed.store.g.read('.operator_request'), [])
})
