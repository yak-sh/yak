// Whole turns of a conversation another host holds, carried on here by a
// native session the runner answers with a fake model.
import { type Item, type Model, ModelError, type Request } from '@yaks/model'
import { equal, test } from '@yaks/testing'
import { transcript } from '@yaks/session'
import { standIn } from '@yaks/session/who'
import { begin } from './agent.ts'
import { defaultUsing } from './default.ts'
import { harness } from './testing.ts'
import { local } from './local.ts'
import { carrying, turns } from './turns.ts'

let asked: Request[] = []
let answeringChat = Promise.withResolvers<void>()
let finishChat = Promise.withResolvers<void>()
// Says how many words it was given in all; a request saying "spent" meets a
// spent allowance.
let fake: Model = async (req) => {
  asked.push(req)
  let words = req.items.filter((i) => i.kind == 'user')
  if (words.at(-1)?.text.includes('Chat during a knock')) {
    answeringChat.resolve()
    await finishChat.promise
  }
  if (JSON.stringify(req.items).includes('spent')) {
    throw new ModelError('limit', 'The plan is spent')
  }
  return {
    id: crypto.randomUUID(),
    model: req.model,
    items: [{ kind: 'assistant', text: `heard ${words.length}` }],
  }
}

let h = await harness()
let a = await local({ h, providers: { openai: fake } })
let by = crypto.randomUUID(), persona = crypto.randomUUID()
let project = crypto.randomUUID()
await h.g.apply([
  { entity: { eid: by }, persona: {}, doc: { title: 'Relay' } },
  {
    entity: { eid: persona },
    persona: { home: project },
    doc: { title: 'Keeper', body: 'Keep the tasks.' },
  },
  { entity: { eid: project }, project: {}, doc: { title: 'Tasks' } },
], { trusted: true })
let turn = turns(h.g, { by }, {
  persona,
  project,
  provider: 'openai',
  model: 'gpt-6-astra',
})
let said = (...words: string[]) =>
  words.map((text) => ({ kind: 'user' as const, text }))
let step = (conversation: string, call: string, ...words: string[]) =>
  carryOn(conversation, call, [], ...words)
// A step whose conversation said `earlier` before its newest words.
let carryOn = (
  conversation: string,
  call: string,
  earlier: Item[],
  ...words: string[]
) =>
  turn({
    model: 'any',
    call,
    conversation,
    items: [...earlier, ...said(...words)],
    tools: [],
  })
let texts = (reply: Awaited<ReturnType<Model>>) =>
  reply.items.map((i) => 'text' in i ? i.text : '')

let first = await step('c1', 'ask-1', 'Hi', 'What is open?')
let second = await step('c1', 'ask-2', 'And now?')
let again = await step('c1', 'ask-2', 'And now?')
let firstAgain = await step('c1', 'ask-1', 'Hi', 'What is open?')
let [row] = await h.g.get([carrying('c1')], ['session', 'filed'])
let session = row as Record<string, Record<string, unknown>>
let spent = await step('c2', 'ask-3', 'spent').catch((e) => e.code)
let before: Item[] = [
  { kind: 'user', text: 'Ship the page' },
  { kind: 'assistant', text: 'Shipped.' },
  { kind: 'user', text: 'Check it' },
  { kind: 'call', id: 'k', name: 'look', args: '{}' },
  { kind: 'result', id: 'k', output: '' },
]
let joined = await carryOn('c3', 'ask-4', before, 'Is it up?')
let later = await carryOn(
  'c3',
  'ask-5',
  [...before, ...said('Is it up?'), { kind: 'assistant', text: 'heard 3' }],
  'Thanks',
)
let lines = (await transcript(h.g, carrying('c3'))).flatMap((b) =>
  b.content ? [[(b.content as { body: string }).body, !!b.output]] : []
)

let owner = crypto.randomUUID()
await h.g.apply([{ entity: { eid: owner }, person: {} }])
let locus = await begin(h.g, 'Before opening chat', {
  by: owner,
  persona,
  project,
  using: await defaultUsing(h.g),
})
await a.idle(locus)
let relay = await standIn(h.g, 'tunnel', crypto.randomUUID(), by, owner)
let askLocus = turns(h.g, relay, { session: locus }, owner)
let chat = (conversation: string, call: string, text: string) => ({
  model: 'any',
  conversation,
  call,
  items: said(text),
  tools: [],
})
let chatReply = await askLocus(
  chat('operator chat', 'chat request', 'From chat'),
)
let phone = chat('phone', 'phone request', 'From phone')
let phoneReply = await askLocus(phone)
let chatAgain = await askLocus(
  chat('operator chat', 'chat request', 'From chat'),
)
let stranger = await standIn(h.g, 'tunnel', crypto.randomUUID(), by)
let denied = await turns(h.g, stranger, { session: locus }, owner)(phone)
  .catch((error) => error.code)
let chatDuringKnock = chat(
  'operator chat',
  'third request',
  'Chat during a knock',
)
let waiting = askLocus(chatDuringKnock)
await answeringChat.promise
await a.send(locus, 'New words while chat is being answered', owner)
finishChat.resolve()
let firstWithKnock = await waiting
await a.idle(locus)
let retriedWithKnock = await askLocus(chatDuringKnock)
await a.close()

test('a turn is answered by the session carrying its conversation', () => {
  equal(texts(first), ['heard 1'])
  equal(texts(second), ['heard 2'])
})

test('one session carries a conversation, wearing the persona in its project', () => {
  equal(session.session?.persona, persona)
  equal(session.filed?.project, project)
})

test('a step asked again is the same turn, answered once', () => {
  equal(texts(again), ['heard 2'])
  equal(texts(firstAgain), ['heard 1'])
  equal(asked.filter((r) => r.conversation == carrying('c1')).length, 2)
})

test('a turn that meets a spent allowance fails as limit', () => {
  equal(spent, 'limit')
})

test('a conversation begins here with what was said in it before', () => {
  equal(texts(joined), ['heard 3'])
  equal(lines, [
    ['Ship the page', false],
    ['Shipped.', true],
    ['Check it', false],
    ['Is it up?', false],
    ['heard 3', true],
    ['Thanks', false],
    ['heard 4', true],
  ])
})

test('what was said before is read once, and the step is one turn', () => {
  equal(texts(later), ['heard 4'])
  equal(asked.filter((r) => r.conversation == carrying('c3')).length, 2)
})

test('the owner’s chat and phone reach the same native locus', () => {
  equal(texts(chatReply), ['heard 2'])
  equal(texts(phoneReply), ['heard 3'])
  equal(texts(chatAgain), ['heard 2'])
  equal(denied, 'arguments')
})

test('a chat request returns its own reply while newer words are answered', () => {
  equal(texts(firstWithKnock), ['heard 4'])
  equal(texts(retriedWithKnock), ['heard 4'])
  equal(asked.filter((r) => r.conversation == locus).length, 5)
})
