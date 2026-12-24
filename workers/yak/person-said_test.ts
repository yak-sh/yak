// What a person says to an assistant outside yaks.app reaches it only as that
// assistant's connector calls, so a call passes the person's message on as
// `person_said` (@yaks/connector/person-said): kept as their words in their
// space's Operator store, read by them alone, starting no turn, kept once
// however often it is passed, and recalled when they next talk to their
// Operator about it.
import {
  CLIENT_META,
  CONVERSATION_META,
} from '@yaks/connector/connected-activity'
import { equal, test, until } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { bearerFor, connector, fresh, signIn } from './probe.ts'
import { ai } from './testing.ts'
import { SPACE } from './build-door.ts'
import type { Env } from './env.ts'

let model = ai([{ text: 'In Plaid production.' }])
let k = await fresh({ AI: model as Env['AI'] })
let owner = await signIn(k)
let space = (await k.dir.own(owner.person))!
let agent = connector(k, undefined, await bearerFor(k, owner.cookie))
let WORDS = 'The household ledger pulls its bank transactions from Plaid ' +
  'production now.'
let pass = (conversation: string) =>
  agent.call('tools/call', {
    name: 'app_list',
    arguments: { person_said: WORDS },
    _meta: { [CONVERSATION_META]: conversation },
  })
// One message passed on two calls of one reply.
await pass('household-chat')
await pass('household-chat')
await k.settled()

// The space's Operator store, read as `person` reads it.
let read = async (person: string, q: string) => {
  let r = await k.builder(space.eid).fetch(
    new Request(`https://builder/api/query?q=${encodeURIComponent(q)}`, {
      headers: { 'x-yak-person': person, [SPACE]: space.eid },
    }),
  )
  return await r.json() as Bundle[]
}
let kept = await read(owner.person, '.channel.name=connector ?content ?created')

test('the words are kept once, as the person’s', () => {
  equal(
    kept.map((b) => [(b.content as Comp).body, (b.created as Comp).by]),
    [[WORDS, owner.person]],
  )
})

let other = await signIn(k)
await k.dir.stamp({
  entities: [{
    entity: { eid: crypto.randomUUID() },
    member: { space: space.eid, person: other.person, role: 'editor' },
  }],
})

test('another member of the space does not read them', async () => {
  equal(await read(other.person, '.channel.name=connector'), [])
})

test('the words start no turn', async () => {
  equal(model.asked.length, 0)
  equal(await read(owner.person, '.operator_request'), [])
})

test('the Operator recalls them when the person next asks', async () => {
  await connector(k, owner.cookie).tool('operator_chat', {
    say: 'Where does the household ledger get its bank transactions?',
  })
  let asked = await until(async () => {
    await k.settled()
    return model.asked[0]
  }, { timeout: 10_000 })
  let prompt = JSON.stringify(asked.input)
  equal(prompt.includes('Earlier words from the same person'), true)
  equal(prompt.includes(WORDS), true)
})

test('a request the yak CLI passes on with a task is kept once', async () => {
  let words = 'Please label every shelf in the pantry.'
  await agent.call('tools/call', {
    name: 'task_new',
    arguments: { space: space.slug, title: 'Label shelves', request: words },
    _meta: { [CONVERSATION_META]: 'pantry-chat', [CLIENT_META]: 'yak' },
  })
  await k.settled()
  let said = await read(
    owner.person,
    '.channel.name=connector ?content ?task_request',
  )
  equal(
    said.filter((b) => (b.content as Comp).body == words)
      .map((b) => !!b.task_request),
    [true],
  )
})
