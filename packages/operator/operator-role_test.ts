// A door's role: the Operator writes it as a doc its persona reads, a turn is
// told which door it came through, and a call to the number greets from it.
import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph/identity'
import { short } from '@yaks/id'
import type { Bundle } from '@yaks/graph'
import { setupOf } from '@yaks/speech/choices'
import type { Space } from '@yaks/platform/directory-types'
import { calling } from './operator-calls.ts'
import type { CallsHost } from './operator-calls-host.ts'
import { greeting } from './operator-call-words.ts'
import { personaFor } from './operator-model.ts'
import { own } from './operator-own.ts'
import { arrivedBy } from './operator-role.ts'
import type { Operator } from './operator-runtime.ts'
import { operatorMemory } from './testing.ts'

let [SPACE, PERSON] = [mint(), mint()]
let NUMBER = '+18668120002', OTHER = '+12695550100'
let GREETING = 'Locust Grove, how can I help?'
let ROLE = `You are the receptionist here.\nGreeting: ${GREETING}`

let store = operatorMemory()
await store.g.apply([
  { entity: { eid: PERSON }, person: {} },
  { entity: { eid: personaFor(SPACE) }, doc: { title: 'Menno' }, persona: {} },
], { trusted: true })

// The role, written with the tool a member's turn holds over its own store.
let kept = own(store, { person: PERSON, member: true })
let write = await kept.tools.find((t) => t.name == 'graph_apply')!.run({
  entity: { eid: mint() },
  call: {
    args: {
      bundles: [{
        entity: { eid: '$role' },
        doc: { title: 'Your role on calls to (866) 812-0002', body: ROLE },
      }],
      // The persona is named by its short id, as the Operator is told it.
      links: [{
        from: short(personaFor(SPACE)),
        relation: 'reads',
        to: '$role',
      }],
    },
  },
  $actor: { by: PERSON },
}, kept.graph) as Bundle[]
await kept.graph.apply(write)

// Someone who has said something to this Operator before.
let KNOWN = mint()
await store.g.apply([
  { entity: { eid: KNOWN }, person: {} },
  {
    entity: { eid: mint() },
    operator_item: { person: KNOWN },
    operator_arrival: { channel: 'text' },
  },
], { trusted: true })

let turn = (channel: string, reply_to: string) =>
  arrivedBy(
    store.g,
    SPACE,
    { channel, reply_to, person: PERSON },
    mint(),
  )

test('a turn by voice is told the number called and its role there', async () => {
  let told = await turn('voice', NUMBER)
  equal(told.startsWith('They called (866) 812-0002. This is the first'), true)
  equal(told.includes('“Your role on calls to (866) 812-0002”'), true)
})

test('a turn says its person has talked with the Operator before', async () => {
  let told = await arrivedBy(
    store.g,
    SPACE,
    { channel: 'text', reply_to: NUMBER, person: KNOWN },
    mint(),
  )
  equal(told.includes('They have talked with you before.'), true)
})

test('a text to the same number has no role written for calls', async () => {
  let told = await turn('text', NUMBER)
  equal(told.startsWith('They texted (866) 812-0002.'), true)
  equal(told.includes('role'), false)
})

test('words from a screen came through no door', async () => {
  equal(await turn('chat', ''), '')
})

let hello = async (to: string) => {
  let call = await calling(
    {
      directory: () => ({
        role: () => Promise.resolve(null),
        reachable: () => Promise.resolve([]),
      }),
    } as unknown as CallsHost,
    { store } as unknown as Operator,
    { eid: SPACE, slug: 'locust', operator: 'Menno' } as Space,
    {
      space: SPACE,
      person: PERSON,
      call: mint(),
      from: '+12695550142',
      to,
      via: 'telnyx',
      at: Date.now(),
    },
    () => undefined,
    {
      setup: setupOf(() => true, {}),
      perMinute: 0,
      hangup: () => Promise.resolve(),
      line: 'telnyx',
    },
  )
  return [call.around.hello, call.how.instructions.includes(ROLE)]
}

test('a call to a number with a role greets from it', async () => {
  equal(await hello(NUMBER), [GREETING, true])
})

test('a call to a number without one greets as before', async () => {
  equal(await hello(OTHER), [greeting('Menno'), false])
})
