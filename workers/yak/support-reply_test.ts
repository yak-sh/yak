// An answer in a support thread an Operator opened (support-reply.ts) reaches
// that Operator conversation, once: a turn of its own where it is an outcome or
// the first answer to what the Operator last said, or a line it reads on its
// next turn. Nothing posts to the person, and only their own conversation takes
// it.
import { receive } from '@yaks/operator/operator-receive'
import { line } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import type { Item, Request } from '@yaks/model'
import { preparedPlatform as platform } from './testing.ts'
import { builderOf, SPACE } from './build-door.ts'
import { directoryOf } from './directory.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { rootOf } from '@yaks/operator/operator-root'
import { answer, open, say } from '@yaks/feedback/support'
import { carry, heard } from './support-reply.ts'
import { meta } from './speaks.ts'

let operatorService = await hostedOperatorService()

let { env } = platform('support-reply')
// The platform store the thread is kept in.
let kept = meta(env)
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
let answered = async (words: string) =>
  (await answer(kept, thread, { words }, { 'x-yak-person': person }))!
let first = await answered('We are looking at the board.')
let opened = asked.length
await carry(env, kept, first)
await carry(env, kept, first)
await service.drain()
let begun = asked.length - opened
let message = await answered(words)
let turns = asked.length
// Carried twice, as a retried run is: kept once.
await carry(env, kept, message)
await carry(env, kept, message)
await service.drain()
let notes = await store.g.read(
  line`.entry.session=${root}&.channel.name=support&.notice&*`,
)
await chat('Did they answer?')
let next = JSON.stringify(asked.at(-1)!.items)

test('the first answer to what the Operator said starts one turn', () => {
  equal(begun, 1)
})

test('a further answer is a note in the conversation it came from, starting no turn', () => {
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

test('the answer to something the Operator added starts a turn', async () => {
  await say(
    kept,
    thread,
    { words: 'Which release has it?', person, session: root },
    null,
    { 'x-yak-person': person },
  )
  let eid = await answered('The one from this morning.')
  let before = asked.length
  await carry(env, kept, eid)
  await service.drain()
  equal(asked.length, before + 1)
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
  // Its input is the conversation's own: no row stands outside it for
  // another member to read.
  equal(
    await store.g.read(line`.operator_request.channel=support`),
    [],
  )
  let told = (await store.g.read(
    line`.entry.session=${root}&.channel.name=support&!notice&*`,
  ))[0] as Record<string, Record<string, unknown>>
  equal([told.intake.item, !!told.system, !!told.heard], [
    undefined,
    true,
    false,
  ])
})

test("an app owner's answer to a visitor steers the turn it starts", async () => {
  let eid = crypto.randomUUID()
  let took = await builderOf(env, space)(() =>
    new Request('https://builder/operator/support', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yak-kernel': '1',
        [SPACE]: space,
      },
      body: JSON.stringify({
        person,
        session: root,
        answer: {
          eid,
          body: 'The owner says yes.',
          turn: true,
          hearsay: true,
          by: null,
          via: null,
        },
      }),
    })
  )
  equal(await took.json(), { session: root })
  await service.drain()
  let inputs = await store.g.read(
    line`.entry.session=${root}&.channel.name=support&.heard&*`,
  )
  equal(inputs.length, 1)
  ok(JSON.stringify(inputs[0].content).includes('The owner says yes.'))
})

test("somebody else's conversation never takes it", async () => {
  let other = crypto.randomUUID()
  let took = await heard(
    env,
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
    () => Promise.reject(new Error('a note starts no Operator')),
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

test("the platform owner's thread is mailed to Shep only when somebody outside the fleet completed it", async () => {
  let yak = (await dir.platform())!.eid
  let fleet = crypto.randomUUID(), partner = crypto.randomUUID()
  await dir.apply({
    entities: [
      { entity: { eid: person }, email: { address: 'ada@example.com' } },
      {
        entity: { eid: fleet },
        person: {},
        email: { address: 'admin@bot.yak.sh' },
      },
      {
        entity: { eid: partner },
        person: {},
        email: { address: 'grace@example.com' },
      },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person, space: yak, role: 'owner' },
      },
    ],
  }, owner)
  // The letters about what `by` completed, and whether the Operator heard it.
  let settled = async (by: string, words: string) => {
    let thread = await open(
      kept,
      { words: 'The menu is cut off.', person, session: root },
      { space, release: 'r', at: new Date().toISOString() },
      null,
      { 'x-yak-person': person },
    )
    let eid = (await answer(kept, thread, { words, complete: true }, {
      'x-yak-person': by,
    }))!
    await carry(env, kept, eid)
    await service.drain()
    let heard = await store.g.read(
      line`.entry.session=${root}&.channel.name=support&*`,
    )
    return {
      mailed: (await kept.query(line`.mail.target=${eid}`)).length,
      heard: heard.some((b) => JSON.stringify(b).includes(words)),
    }
  }
  equal(await settled(fleet, 'The menu fits now.'), { mailed: 0, heard: true })
  equal(await settled(partner, 'The menu wraps now.'), {
    mailed: 1,
    heard: true,
  })
})
