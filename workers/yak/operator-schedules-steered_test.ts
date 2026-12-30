import { receive } from '@yaks/operator/operator-receive'
import { line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Item } from '@yaks/model'
import type { Binding } from '@yaks/cloudflare-mail'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { present } from './whereabouts.ts'

let operatorService = await hostedOperatorService()

// A wake keeps whether the turn that set it was steered (T-3461): a
// privileged act it carries, or one its words lead to, waits for the
// person's tap when it fires only where someone else's words may have asked
// for it. Set in the person's own turn, it runs unasked (T-3155).
// The invitation is a test side effect. A missing sender bounces it back
// into the Operator conversation, racing the next scripted scheduling turn.
let sent: (string | string[])[] = []
let { env } = platform('operator-wakes-steered', {
  MAIL: {
    send: (letter) => {
      sent.push(letter.to)
      return Promise.resolve({ messageId: 'sent' })
    },
  } satisfies Binding,
})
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

let call = (name: string, args: unknown): Item[] => [{
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
}]
let added = (who: string) => ({ email: `${who}@x.example`, role: 'owner' })
// Words naming whom to add: a wake that calls member_add, or one whose words
// or helper's brief ask the turn they start to call it.
let service = operatorService(
  env,
  { person, role: 'owner', space: eid },
  operatorModel((req) => {
    let last = req.items.at(-1)
    let said = req.items.findLast((i) => i.kind == 'user')
    let words = said?.kind == 'user' ? said.text : ''
    let who = words.match(/(\w+) as owner/)?.[1]
    let items: Item[] = last?.kind == 'result' || !who
      ? [{ kind: 'assistant', text: 'Done.' }]
      : words.includes('Now add')
      ? call('member_add', added(who))
      : words.includes('Later, say')
      ? call('wake_new', { note: `Now add ${who} as owner`, at: '10m' })
      : words.includes('Later, help')
      ? call('wake_new', { brief: `Now add ${who} as owner`, at: '10m' })
      : call('wake_new', { tool: 'member_add', args: added(who), at: '10m' })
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
await present(env, { person, channel: 'operator', place: eid, state: 'here' })

// What the store still owes and the newest lines it holds: why a drain ended
// before a wake was set (bug 621f4483).
let left = async () => {
  let owed = await store.g.read('.effect&*')
  let lines = await store.g.read('.entry&.order=-created.at&.limit=6&*')
  return JSON.stringify({
    now: new Date().toISOString(),
    running: store.fx.running(),
    owed: owed.map((b) => b.effect),
    lines: lines.map(({ created, content, call, failed }) => ({
      created,
      content,
      call,
      failed,
    })),
  })
}

// Set a wake from words on `channel`, then fire it: whether its act ran.
let fired = async (channel: string, say: string) => {
  let before = new Set(
    (await store.g.read(line`.wake.for=${person}`)).map((b) => b.entity.eid),
  )
  await receive(store, { space: eid, person, channel }, say)
  await service.drain()
  let [set] = (await store.g.read(line`.wake.for=${person}&*`))
    .filter((b) => !before.has(b.entity.eid))
  if (!set) throw new Error(`no wake was set by "${say}": ${await left()}`)
  await store.g.apply([{
    entity: set.entity,
    wake: { at: new Date().toISOString() },
  }], { trusted: true })
  await service.drain()
  return set
}
let ran = async (who: string) =>
  (await store.g.read('.result&*')).some((b: Bundle) =>
    JSON.stringify(b.content).includes(`${who}@x.example is invited`)
  )
let asked = async (who: string) =>
  (await store.g.read('.operator_approval&*')).some((b: Bundle) =>
    JSON.stringify(b.operator_approval).includes(`${who}@x.example`)
  )

let cases: [string, string, string, string, 'ran' | 'asked'][] = [
  [
    'the person asks for a scheduled act',
    'chat',
    'In ten minutes, add ann as owner',
    'ann',
    'ran',
  ],
  [
    'their machine relays an ask for a scheduled act',
    'machine',
    'In ten minutes, add bob as owner',
    'bob',
    'asked',
  ],
  [
    'the person sets words that lead to an act',
    'chat',
    'Later, say: add cat as owner',
    'cat',
    'ran',
  ],
  [
    'their machine relays words that lead to an act',
    'machine',
    'Later, say: add dan as owner',
    'dan',
    'asked',
  ],
  [
    'the person briefs a helper to act',
    'chat',
    'Later, help: add eve as owner',
    'eve',
    'ran',
  ],
  [
    'their machine relays a brief to act',
    'machine',
    'Later, help: add fay as owner',
    'fay',
    'asked',
  ],
]
let outcomes: [string, string][] = []
for (let [why, channel, say, who] of cases) {
  await fired(channel, say)
  outcomes.push([
    why,
    await ran(who) ? 'ran' : await asked(who) ? 'asked' : 'neither',
  ])
}

test("a wake's act waits for the tap only when someone else's words set it", () => {
  assertEquals(outcomes, cases.map(([why, , , , want]) => [why, want]))
  assertEquals(sent.flat().sort(), [
    'ann@x.example',
    'cat@x.example',
    'eve@x.example',
  ])
})
