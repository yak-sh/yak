import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { graph } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { sessionDoc } from './comp.ts'
import { answerOf } from './answer.ts'

let vocab = loadVocab([kernelDoc, sessionDoc, toolsDoc])
let g = graph({ storage: ram(vocab), vocab })
let lines = (session: string, ...said: object[]) =>
  said.map((b, i) => ({
    entity: { eid: `${session}-${i + 1}` },
    entry: { session, seq: i + 1 },
    ...b,
  }))
let words = (body: string) => ({ content: { body } })
let reply = (body: string) => ({ content: { body }, output: {} })
// A conversation asked twice: the second words start a helper, whose report
// comes back after a quick word and is answered.
await g.apply([
  { entity: { eid: 'talk' }, session: {} },
  {
    entity: { eid: 'helper' },
    session: {},
    spawned: { parent: 'talk', call: 'talk-4' },
  },
  ...lines(
    'talk',
    words('What is due?'),
    reply('Nothing today.'),
    words('Check the app'),
    { call: {} },
    reply('Looking into it.'),
    {
      ...words('child helper settled\nIt is fine.'),
      delivery: { child: 'helper' },
    },
    reply('The app is fine.'),
  ),
  ...lines('helper', words('Check the app'), reply('It is fine.')),
  // Words given while a reply was being written (`late-4`) are the next
  // reply's: the first answers only what its ask was sent with.
  { entity: { eid: 'late' }, session: {} },
  ...lines(
    'late',
    words('Write the guide'),
    { ask: { through: 'late-1' } },
    words('And the logo?'),
    { ...reply('The guide.'), output: { source: 'late-2' } },
  ),
  // Words given just after a reply was written, before its step was told
  // (`after-4`): the reply still answers its own turn's words.
  { entity: { eid: 'after' }, session: {} },
  ...lines(
    'after',
    words('Join us'),
    { ask: { through: 'after-1' } },
    { ...reply('I joined.'), output: { source: 'after-2' } },
    words('Just listen'),
  ),
  {
    entity: { eid: 'aside' },
    session: {},
    spawned: { parent: 'talk', call: 'talk-4' },
  },
  ...lines('aside', words('Look'), reply('Found it.'), words('And more')),
  // A reply's thought comes before it, and is no reply.
  { entity: { eid: 'thinking' }, session: {} },
  ...lines(
    'thinking',
    words('Answer Theo'),
    { content: { body: 'Theo wants a guide.' }, reasoning: {}, output: {} },
    reply('Replied to Theo in #founders.'),
  ),
  // A turn that says a line beside its call before its reply (T-7587).
  { entity: { eid: 'interim' }, session: {} },
  ...lines(
    'interim',
    words('Post the notice'),
    { ask: { through: 'interim-1' } },
    { ...reply('Tap Approve.'), output: { source: 'interim-2' } },
    words('Yes, post it.'),
    { ask: { through: 'interim-4' } },
    { ...reply("I'll check."), output: { source: 'interim-5' } },
    { call: { name: 'read_open', source: 'interim-5' } },
    { result: { call: 'interim-7' }, content: { body: 'The read' } },
    { ask: { through: 'interim-8' } },
    { ...reply('Posted.'), output: { source: 'interim-9' } },
  ),
  { entity: { eid: 'stopped' }, session: {} },
  ...lines(
    'stopped',
    words('Tidy up'),
    { stop: {}, content: { body: 'Stopped by the person watching.' } },
  ),
])

test("a conversation's turn answers the words its helper's report stands for", async () => {
  let answer = await answerOf(g, 'talk')
  assertEquals(
    [
      answer.text,
      answer.mark?.entity.eid,
      answer.given.map((b) => b.entity.eid),
    ],
    ['The app is fine.', 'talk-6', ['talk-3']],
  )
})

// A long conversation told of a helper that none of its calls started.
await g.apply([
  { entity: { eid: 'long' }, session: {} },
  { entity: { eid: 'uncalled' }, session: {}, spawned: { parent: 'long' } },
  ...lines(
    'long',
    ...Array.from({ length: 150 }, () => [words('More?'), reply('Yes.')])
      .flat(),
    { ...words('child uncalled settled'), delivery: { child: 'uncalled' } },
    reply('The caller is unknown.'),
  ),
])

test('a report no call started is answered without reading the conversation back to its start', async () => {
  let read = 0
  let counting = {
    ...g,
    read: (async (...args: Parameters<typeof g.read>) => {
      let rows = await g.read(...args)
      read += rows.length
      return rows
    }) as typeof g.read,
  }
  let answer = await answerOf(counting, 'long')
  assertEquals(
    [answer.text, answer.mark?.entity.eid, answer.given],
    ['The caller is unknown.', 'long-301', []],
  )
  assert(read < 100, `${read} rows read of a conversation of 302 lines`)
})

test("a helper's turn answers nobody's words: its report is its parent's", async () => {
  let answer = await answerOf(g, 'helper')
  assertEquals([answer.text, answer.given], ['It is fine.', []])
})

test('a line said beside a call is no answer: the turn answers its words with its reply', async () => {
  let answer = await answerOf(g, 'interim')
  assertEquals(
    [answer.text, answer.given.map((b) => b.entity.eid)],
    ['Posted.', ['interim-4']],
  )
})

test('a stopped turn answers its words with the stop, and is no fault', async () => {
  let answer = await answerOf(g, 'stopped')
  assertEquals(
    [answer.text, answer.fault, answer.given.map((b) => b.entity.eid)],
    ['Stopped by the person watching.', undefined, ['stopped-1']],
  )
})

test('a reply answers the words its ask heard, not those given while it was written', async () => {
  let first = await answerOf(g, 'late')
  let [ask, logo] = lines(
    'late',
    ...Array(4),
    { ask: { through: 'late-4' } },
    { ...reply('Logo set.'), output: { source: 'late-5' } },
  ).slice(4)
  await g.apply([ask, logo])
  let next = await answerOf(g, 'late')
  assertEquals(
    [first, next].map((a) => [
      a.text,
      a.mark?.entity.eid,
      a.given.map((b) => b.entity.eid),
    ]),
    [['The guide.', 'late-1', ['late-1']], [
      'Logo set.',
      'late-3',
      ['late-3'],
    ]],
  )
})

test('a reply said while newer words wait answers its own turn, however late they came', async () => {
  let read = async (session: string, replied: boolean) => {
    let a = await answerOf(g, session, undefined, replied)
    return [a.text, a.fault, a.given.map((b) => b.entity.eid)]
  }
  assertEquals(
    await Promise.all([
      read('after', true),
      read('aside', true),
      read('after', false),
    ]),
    [
      ['I joined.', undefined, ['after-1']],
      ['Found it.', undefined, []],
      ['I joined.', undefined, ['after-1']],
    ],
  )
})

// The end of a turn is read after it is seen to have ended, and words can land
// between the two.
let late = async (session: string, ended: boolean, ...said: object[]) => {
  await g.apply([
    { entity: { eid: session }, session: ended ? { ended } : {} },
    ...lines(session, ...said),
  ], { trusted: true })
  let a = await answerOf(g, session)
  return [a.text, a.fault, a.given.map((b) => b.entity.eid)]
}
let report = {
  ...words('child helper settled'),
  delivery: { child: 'helper' },
}

test("a helper's report landing after a turn chose to say nothing is no fault of it", async () => {
  assertEquals(
    await late(
      'quiet',
      false,
      words('Carry on'),
      {
        ask: { through: 'quiet-1' },
      },
      { ...reply(''), output: { source: 'quiet-2' } },
      report,
    ),
    ['(listening)', undefined, ['quiet-1']],
  )
})

test('a turn that failed keeps its own fault when words land after it', async () => {
  let broke = {
    ...words('Unknown: no such prop'),
    exception: { type: 'Unknown', value: 'no such prop' },
  }
  let empty = {
    ...words('ended without an answer'),
    notice: {},
    failed: { reason: 'ended without an answer' },
    output: { source: 'empty-4' },
  }
  let threw = await late(
    'threw',
    false,
    words('Go'),
    {
      ask: { through: 'threw-1' },
    },
    broke,
    words('And?'),
  )
  let none = await late(
    'empty',
    false,
    words('One'),
    reply('Done.'),
    words('Two'),
    { ask: { through: 'empty-3' } },
    empty,
    words('Three'),
  )
  assertEquals(
    [threw.slice(1), none.slice(1)],
    [
      ['Unknown: no such prop', ['threw-1']],
      ['ended without an answer', ['empty-3']],
    ],
  )
})

test('words left when a session is over ended without an answer', async () => {
  let over = await late(
    'over',
    true,
    words('One'),
    reply('Done.'),
    words('Two'),
  )
  assertEquals(over.slice(1), ['ended without an answer', ['over-3']])
})

test('words that fill the newest page still leave the ended turn its answer', async () => {
  let many = Array.from({ length: 40 }, (_, i) => words(`More ${i}`))
  assertEquals(
    await late('many', false, words('One'), reply('Done.'), ...many),
    ['Done.', undefined, ['many-1']],
  )
})

test("a reply's thought is never its answer", async () => {
  let answer = await answerOf(g, 'thinking')
  assertEquals(
    [answer.text, answer.given.map((b) => b.entity.eid)],
    ['Replied to Theo in #founders.', ['thinking-1']],
  )
})
