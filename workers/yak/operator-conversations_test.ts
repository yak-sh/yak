// The conversation tools, as a space's Builder answers them: words begun and
// carried on as the person, and read back by them.
import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { agentEid } from '@yaks/platform/instrument'
import { readyTasks } from '@yaks/operator/operator-tasks'
import { attachmentKey } from '@yaks/serving/space-file'
import { addressOf } from '@yaks/blob'
import { preparedPlatform as platform } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { calls } from '../../packages/operator/testing-kernel.ts'
import { conversationAt } from '@yaks/operator/operator-conversations'

let operatorService = await hostedOperatorService()

let p = platform('operator-conversations')
let person = mint()
let space = await p.dir.mint(person, 'talk', 'Talk', {
  'x-yak-person': person,
  'x-yak-role': 'owner',
})
let service = operatorService(p.env, { person, space, role: 'owner' }, {
  directory: () => p.dir,
  ...operatorModel((req) =>
    Promise.resolve({
      id: mint(),
      model: req.model,
      items: [{ kind: 'assistant', text: 'Heard.' }],
      cost: 0.001,
    })
  ),
})
let at = (await p.dir.at(space))!
// An agent holding the person's credential is named by the kernel
// (build-door.ts `storeDoor`); the person at their own page is not.
let talk = async (
  tool: string,
  args: Record<string, unknown>,
  actor?: string,
  files?: Parameters<typeof calls>[5],
  id?: string,
) => {
  let who = { person, role: 'owner' as const, ...actor ? { actor } : {} }
  let answer = await calls(service.binding, at, who, tool, args, files, id)
  return JSON.parse((await answer.json())[0].content.body)
}

// What the task review would take up after each commit that begins one.
let { g } = service.store
let { apply } = g
let commits = 0
let swept: string[] = []
// Sessions that owe a run, by their `using`, before they name their person.
let nobodys: string[] = []
g.apply = (async (...a: Parameters<typeof apply>) => {
  let out = await apply(...a)
  commits++
  swept.push(...(await readyTasks(g, g)).map((b) => b.entity.eid))
  nobodys.push(
    ...(await g.read('.session .using !works_for .fields=entity.eid'))
      .map((b) => b.entity.eid),
  )
  return out
}) as typeof apply
let started = await talk('conversation_start', {
  prompt: 'Hi.',
  request: 'r1',
})
g.apply = apply
let again = await talk('conversation_start', { prompt: 'Hi.', request: 'r1' })
await service.drain()
await talk('conversation_send', { session: started.session, text: 'More.' })
await service.drain()
let read = await talk('conversation_read', { session: started.session })
let lines = await talk('conversation_read', {
  session: started.session,
  lines: true,
})
let recent = await talk('conversation_recent', {})

test('words begun once and carried on are read back as their messages and every line', () => {
  equal(again.session, started.session)
  equal(
    read.messages.map((m: { role: string }) => m.role),
    ['user', 'assistant', 'user', 'assistant'],
  )
  equal(lines.entries.some((b: { prompt?: unknown }) => b.prompt), true)
  equal(recent.conversations[0].session, started.session)
})

test("a conversation's task is never open work for the task review", () => {
  equal(commits > 0, true)
  equal(swept, [])
})

// A worker may claim a session's first run as soon as it is owed, and finds the
// person's kept tool lists by the person the session names.
test('a conversation names its person in the commit that owes its first run', () => {
  equal(commits > 0, true)
  equal(nobodys, [])
})

// An agent's words to the Operator are its own, said for the person
// (M-31958): the conversation and its task stay the person's, while what the
// person said before (the recall @yaks/memory/earlier reads, by its writer)
// never counts them.
let agent = agentEid(person, 'yak')
let briefed = await talk(
  'conversation_start',
  { prompt: 'Stop work on this task now.' },
  agent,
)
await service.drain()
await talk(
  'conversation_send',
  { session: briefed.session, text: 'And discard the draft.' },
  agent,
)
await service.drain()
let briefs = await service.store.g.read(
  line`.entry.session=${briefed.session} .intake !notice .fields=created.by`,
)
let task = await service.store.g.read(
  line`.contains .edge.to=${briefed.session} .fields=edge.from`,
)
let filed = await service.store.g.get(
  task.map((b) => String((b.edge as { from: string }).from)),
  ['created'],
)
let theirs = await talk('conversation_read', { session: briefed.session })

test("an agent's words are recorded as the agent's, in the person's conversation", () => {
  equal(briefs.map((b) => (b.created as { by: string }).by), [agent, agent])
  equal(filed.map((b) => (b.created as { by: string }).by), [agent])
  equal(
    theirs.messages.filter((m: { role: string }) => m.role == 'user').length,
    2,
  )
})

// A task's conversation can hold far more than its Builder can: carrying it
// on reads back to the turn its words begin, never every earlier line at once.
let earlier = await talk('conversation_start', { prompt: 'Begin.' })
let long = 'Earlier report. '.repeat(400)
let history = 300
for (let i = 0; i < history; i++) {
  await service.store.g.apply([{
    entity: { eid: mint() },
    entry: { session: earlier.session },
    intake: {},
    content: { body: long },
  }])
}
await service.drain()
let [link] = await service.store.g.read(
  line`.contains .edge.to=${earlier.session} .fields=edge.from`,
)
let most = 0
let { read: reading } = service.store.g
service.store.g.read = (async (...a: Parameters<typeof reading>) => {
  let rows = await reading(...a)
  most = Math.max(
    most,
    rows.filter((b) => (b.content as { body?: string })?.body == long).length,
  )
  return rows
}) as typeof reading
let run = await talk('operator_chat', {
  task: (link.edge as { from: string }).from,
  say: 'Once more.',
})
service.store.g.read = reading

test('carrying on a long conversation answers without reading its whole history', () => {
  equal([run.status, run.text], ['settled', 'Heard.'])
  equal(most < history, true)
})

// operator_chat takes the ids operator_read takes: a conversation's own, or a
// line of it.
let bySession = await talk('operator_chat', {
  task: earlier.session,
  say: 'By its session.',
})
let byLine = await talk('operator_chat', {
  task: started.input,
  say: 'By a line.',
})
let chore = mint()
let helper = mint()
await service.store.g.apply([
  {
    entity: { eid: chore },
    task: {},
    doc: { title: 'Sweep' },
    $actor: { by: person },
  },
  {
    entity: { eid: helper },
    session: { operator: false, task: chore },
    spawned: { parent: earlier.session },
    $actor: { by: person },
  },
], { trusted: true })
let refused = (id: string) =>
  conversationAt(service.store, { person, space }, id).then(
    () => '',
    (e: Error) => e.message,
  )
let unworked = await refused(chore)
let helped = await refused(helper)

test("a conversation's own id or a line of it carries that conversation on", () => {
  equal(
    [bySession.session, bySession.task, byLine.session],
    [earlier.session, run.task, started.session],
  )
})

test('an id that cannot be carried on is refused with what can be', () => {
  equal(unworked.includes(`${chore} is a task no conversation works on.`), true)
  equal(unworked.includes('operator_read'), true)
  equal(helped.includes(`Pass task ${run.task}, the conversation`), true)
})

// Files the chat page kept for words to the person's machine go with them,
// by the names they were sent with, though nobody had sent them before.
let note = new TextEncoder().encode('Remember the milk.')
let sha = await addressOf(note)
await p.env.BLOBS.put(attachmentKey(at, sha), note)
let withFile = await talk(
  'conversation_send',
  { session: started.session, text: 'See the note.', request: 'r9' },
  undefined,
  [{ name: 'Notes.txt', media_type: 'text/plain', address: sha, size: 18 }],
)
await service.drain()
let attachedTo = await service.store.g.read(
  line`.attachment.artifact=${sha} .fields=attachment.name,attachment.message`,
)

test('files kept with words go beside them, by the names they were sent with', () => {
  equal(typeof withFile.input, 'string')
  equal(
    attachedTo.map((b) => (b.attachment as { name: string }).name),
    ['Notes.txt'],
  )
  equal(
    (attachedTo[0].attachment as { message: string }).message,
    withFile.input,
  )
})

// A deploy can reset the Operator under a call, and the kernel sends the call
// again under its id: after its words were taken in, or, for a chat being
// begun, between its session and its words.
let saidIn = async (session: string) =>
  (await talk('conversation_read', { session })).messages
    .filter((m: { role: string }) => m.role == 'user').length
let chatId = mint()
let cut = false
let { apply: applying } = service.store.g
service.store.g.apply = (async (...a: Parameters<typeof applying>) => {
  let rows = a[0] as { content?: { body?: string } }[]
  if (!cut && rows.some((b) => b.content?.body == 'Plan the picnic.')) {
    cut = true
    throw new Error('Durable Object reset because its code was updated.')
  }
  return await applying(...a)
}) as typeof applying
let picnic = { say: 'Plan the picnic.' }
let chatting = () => talk('operator_chat', picnic, undefined, undefined, chatId)
await chatting().catch(() => {})
service.store.g.apply = applying
let finished = await chatting()
let repeated = await chatting()
let begunOnce = await saidIn(finished.session)
let sendId = mint()
let carry = () =>
  talk(
    'operator_chat',
    { task: finished.task, say: 'Add lemonade.' },
    undefined,
    undefined,
    sendId,
  )
let carriedOnce = [await carry(), await carry()]

test('a chat sent again under its call id is one chat, its words said once', async () => {
  equal(cut, true)
  equal([finished.status, finished.text], ['settled', 'Heard.'])
  equal(
    [repeated.session, repeated.task, repeated.text],
    [finished.session, finished.task, 'Heard.'],
  )
  equal(begunOnce, 1)
  equal(carriedOnce.map((r) => r.session), [finished.session, finished.session])
  equal(carriedOnce.map((r) => r.text), ['Heard.', 'Heard.'])
  equal(await saidIn(finished.session), 2)
})
