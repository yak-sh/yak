// An answer in a support thread an Operator opened (support-reply.ts) reaches
// that Operator conversation, once: a line it reads on its next turn, or a
// turn of its own where it is an outcome. Nothing posts to the person, and
// only their own conversation takes it.
import { line } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import type { Item, Request } from '@yaks/model'
import { platform } from './directory-rows-probe.ts'
import { directoryOf } from './directory.ts'
import { operatorModel, operatorService } from './operator-testing.ts'
import { receive } from './operator-channels.ts'
import { rootOf } from '@yaks/platform/operator-root'
import { answer, open } from './support.ts'
import { carry, heard } from './support-reply.ts'

let { env } = platform('support-reply')
// The platform store the thread is kept in.
let kept = env.META!
let dir = directoryOf(env.STORE)
let person = crypto.randomUUID(), space = crypto.randomUUID()
let owner = { 'x-yak-person': person, 'x-yak-role': 'owner' }
await dir.apply({
  entities: [
    { entity: { eid: person }, person: {}, doc: { title: 'Ada' } },
    { entity: { eid: space }, space: { slug: 'ada', store: 'ada' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space, role: 'owner' },
    },
  ],
}, owner)

let asked: Request[] = []
let reply = (text: string): Item[] => [{ kind: 'assistant', text }]
let service = operatorService(
  env,
  { person, role: 'owner', space },
  operatorModel((req) => {
    asked.push(req)
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: reply('Noted.'),
      cost: 0.001,
    })
  }),
)
env.BUILDER = service.binding
let { store } = service
let chat = async (words: string) => {
  await receive(store, { space, person, channel: 'chat' }, words)
  await service.drain()
}
await chat('The board scrolls sideways; tell yaks.app.')

// The thread the conversation opened with feedback, and Shep's answer.
let root = rootOf(space, person)
let words = 'Fixed: the board wraps on a phone now.'
let thread = await open(
  kept,
  { words: 'The board scrolls sideways.', person, session: root },
  { space, release: 'r', at: new Date().toISOString() },
  null,
  { 'x-yak-person': person },
)
let message = (await answer(
  kept,
  thread,
  { words },
  { 'x-yak-person': person },
))!
let turns = asked.length
// Carried twice, as a retried run is: kept once.
await carry(env, kept, message)
await carry(env, kept, message)
await service.drain()
let notes = await store.g.read(
  line`.entry.session=${root}&.channel.name=support&*`,
)
await chat('Did they answer?')
let next = JSON.stringify(asked.at(-1)!.items)

test('the answer is a note in the conversation it came from, starting no turn', () => {
  equal(notes.length, 1)
  ok(notes[0].notice && notes[0].system)
  equal((notes[0].entry as { from: string }).from, 'yaks.app')
  equal(asked.length, turns + 1, 'only the person’s next words asked a turn')
})

test('the next turn reads the answer once', () => {
  equal(next.split(words).length - 1, 1)
})

// The Updates that carry an answer: the chat's own replies also post one.
let posted = async (said: string) =>
  (await store.g.read(line`.notification&?doc`)).filter((b) =>
    JSON.stringify(b).includes(said) || JSON.stringify(b).includes(thread)
  )

test('nothing posts to the person: what they are told is up to the Operator', async () => {
  equal(await posted(words), [])
  let { body } = (notes[0] as Record<string, unknown>).content as {
    body: string
  }
  ok(body.includes('your person may not have seen it'))
})

test('an outcome starts a turn that may tell them, kept once', async () => {
  let done = (await answer(
    kept,
    thread,
    { words: 'It is done.', complete: true },
    { 'x-yak-person': person },
  ))!
  let before = asked.length
  await carry(env, kept, done)
  await carry(env, kept, done)
  await service.drain()
  equal(asked.length, before + 1)
  ok(JSON.stringify(asked.at(-1)!.items).includes('It is done.'))
  equal(await posted('It is done.'), [])
})

test("somebody else's conversation never takes it", async () => {
  let other = crypto.randomUUID()
  let took = await heard(
    store,
    {
      person: other,
      session: root,
      answer: {
        eid: crypto.randomUUID(),
        body: 'not yours',
        turn: false,
        hearsay: false,
        by: null,
        via: null,
      },
    },
    space,
    () => undefined,
  )
  equal(took.session, null)
  equal(
    (await store.g.read(
      line`.entry.session=${root}&.content&.channel.name=support&*`,
    ))
      .filter((b) => JSON.stringify(b.content).includes('not yours')).length,
    0,
  )
})
