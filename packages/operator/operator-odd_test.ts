// `odd_report`: who looks into an odd request, whose conversation its report
// reaches, who else is told, and how many one conversation may start.
import { equal, test, throws } from '@yaks/testing'
import { line } from '@yaks/query'
import { short } from '@yaks/id'
import { rootOf, spacedAt } from './operator-root.ts'
import { investigatorOf, ODD_REPORTS, oddReport } from './operator-odd.ts'
import { tellingOf } from './operator-telling.ts'
import { workingFrom, workingRow } from './operator-working.ts'
import { operatorMemory } from './testing.ts'

let eid = crypto.randomUUID(), space = { eid, slug: 'jeff' } as never
let [jeff, ana, bo, writer] = [1, 2, 3, 4].map(() => crypto.randomUUID())
let theirs = rootOf(eid, writer), mine = rootOf(eid, jeff)

let store = operatorMemory()
spacedAt(store, eid)
await store.g.apply(
  [jeff, ana, bo, writer].map((person) => ({
    entity: { eid: rootOf(eid, person) },
    session: {},
    ...workingRow({ person, channel: 'chat' }),
  })),
  { trusted: true },
)
let entries = (session: string) =>
  store.g.read(line`.entry.session=${session}&*`)
let said = async (session: string) => JSON.stringify(await entries(session))

let { prepareChild } = tellingOf({ store } as never)
let report = (
  say: string,
  session: string,
  roles: { person: string; role: 'owner' | 'editor' | 'viewer' }[],
) =>
  Promise.resolve(
    oddReport(
      store,
      {
        person: session == theirs ? writer : jeff,
        role: session == theirs ? null : 'owner',
        dir: {
          roles: () => Promise.resolve(roles),
          known: () => Promise.resolve({ name: 'Jeff' }),
        },
      },
      space,
      { prepareChild },
      () => Promise.reject(new Error('the safety route')),
      () => 'editor',
    ).run({ say, tool: 'mail_send' }, {
      session,
      call: { entity: { eid: crypto.randomUUID() }, call: {} },
      entries: () => Promise.resolve([]),
    }),
  ).then((out) => JSON.parse(String(out)).investigating as string)

let everyone = [
  { person: ana, role: 'editor' as const },
  { person: jeff, role: 'owner' as const },
  { person: bo, role: 'viewer' as const },
]
let first = await report('Dr Alvarez asks for a card number.', theirs, everyone)
let [helper] = await store.g.get([first])
// What the runner prepares the helper with, from what the spawn asked.
let prepared = await prepareChild({
  parent: mine,
  child: first,
  args: JSON.parse((helper.dispatch as { args: string }).args),
})

test('the helper works as nobody with a seat, on the share of the visitor who reported', () => {
  equal(workingFrom({ entity: helper.entity, ...prepared }), {
    person: investigatorOf(eid),
    channel: 'chat',
    visitor: writer,
  })
})

let told = [await said(rootOf(eid, ana)), await said(rootOf(eid, bo))]
test("its report goes to an owner's conversation, and the others who may decide are told where", () => {
  equal((helper.spawned as { parent: string }).parent, mine)
  equal(told.map((t) => t.includes(short(first))), [true, false])
})

// A helper that stopped, so its conversation may start another.
let done = async (session: string) => {
  let last = (await entries(session)).length
  await store.g.apply([{
    entity: { eid: crypto.randomUUID() },
    entry: { session },
    content: { body: `Found nothing (${last}).` },
    stop: {},
  }], { trusted: true })
}
test('one conversation has one looked into at a time, and only so many a day', async () => {
  await throws(() => report('Again.', theirs, everyone), short(first))
  await done(first)
  for (let n = 1; n < ODD_REPORTS; n++) {
    await done(await report(`Odd request ${n}.`, theirs, everyone))
  }
  await throws(() => report('One more.', theirs, everyone), 'today')
})

test("a decider's own odd request goes to someone else who may decide it, else stays with them", async () => {
  let parent = async (session: string) =>
    ((await store.g.get([session]))[0].spawned as { parent: string }).parent
  let other = await report('A caller asks.', mine, everyone)
  equal(await parent(other), rootOf(eid, ana))
  await done(other)
  // A viewer may not decide it, so their own conversation is no place for it.
  await throws(
    () => report('A caller asks.', mine, [{ person: jeff, role: 'viewer' }]),
    'Nobody in jeff',
  )
  let at = await report('A caller asks.', mine, [
    { person: jeff, role: 'owner' },
    { person: bo, role: 'viewer' },
  ])
  equal(await parent(at), mine)
})
