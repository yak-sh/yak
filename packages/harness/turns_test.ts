// Whole turns of a conversation another host holds, carried on here by a
// native session the runner answers with a fake model.
import { type Model, ModelError, type Request } from '@yaks/model'
import { equal, test } from '@yaks/testing'
import { harness } from './testing.ts'
import { local } from './local.ts'
import { carrying, turns } from './turns.ts'

let asked: Request[] = []
// Says how many words it was given in all; a request saying "spent" meets a
// spent allowance.
let fake: Model = (req) => {
  asked.push(req)
  let said = req.items.filter((i) => i.kind == 'user').length
  if (JSON.stringify(req.items).includes('spent')) {
    return Promise.reject(new ModelError('limit', 'The plan is spent'))
  }
  return Promise.resolve({
    id: crypto.randomUUID(),
    model: req.model,
    items: [{ kind: 'assistant', text: `heard ${said}` }],
  })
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
let step = (conversation: string, call: string, ...words: string[]) =>
  turn({
    model: 'any',
    call,
    conversation,
    items: words.map((text) => ({ kind: 'user' as const, text })),
    tools: [],
  })
let texts = (reply: Awaited<ReturnType<Model>>) =>
  reply.items.map((i) => 'text' in i ? i.text : '')

let first = await step('c1', 'ask-1', 'Hi', 'What is open?')
let second = await step('c1', 'ask-2', 'And now?')
let again = await step('c1', 'ask-2', 'And now?')
let [row] = await h.g.get([carrying('c1')], ['session', 'filed'])
let session = row as Record<string, Record<string, unknown>>
let spent = await step('c2', 'ask-3', 'spent').catch((e) => e.code)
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
  equal(asked.filter((r) => r.conversation == carrying('c1')).length, 2)
})

test('a turn that meets a spent allowance fails as limit', () => {
  equal(spent, 'limit')
})
