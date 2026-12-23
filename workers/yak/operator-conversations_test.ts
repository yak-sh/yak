// The conversation tools, as a space's Builder answers them: words begun and
// carried on as the person, and read back by them.
import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { agentEid } from '@yaks/platform/instrument'
import { readyTasks } from '@yaks/platform/operator-tasks'
import { attachmentKey } from '@yaks/platform/attachment-key'
import { addressOf } from '@yaks/blob'
import { platform } from './directory-rows-probe.ts'
import { operatorModel, operatorService } from './operator-testing.ts'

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
// An agent holding the person's credential is named by the kernel
// (build-door.ts `operatorDoor`); the person at their own page is not.
let talk = async (
  tool: string,
  args: object,
  actor?: string,
  kept?: object[],
) =>
  await (await service.binding.get(space).fetch(
    new Request('https://builder/operator/talk', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-space-eid': space,
        'x-yak-person': person,
        ...actor ? { 'x-yak-actor': actor } : {},
      },
      body: JSON.stringify({ tool, args, kept }),
    }),
  )).json()

// What the task review would take up after each commit that begins one.
let { g } = service.store
let { apply } = g
let commits = 0
let swept: string[] = []
g.apply = (async (...a: Parameters<typeof apply>) => {
  let out = await apply(...a)
  commits++
  swept.push(...(await readyTasks(g, g)).map((b) => b.entity.eid))
  return out
}) as typeof apply
let started = await talk('conversation_start', { prompt: 'Hi.', request: 'r1' })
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
let run = await (await service.binding.get(space).fetch(
  new Request('https://builder/operator/run', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-space-eid': space,
      'x-yak-person': person,
    },
    body: JSON.stringify({
      task: (link.edge as { from: string }).from,
      say: 'Once more.',
    }),
  }),
)).json()
service.store.g.read = reading

test('carrying on a long conversation answers without reading its whole history', () => {
  equal([run.status, run.text], ['settled', 'Heard.'])
  equal(most < history, true)
})

// Files the chat page kept for words to the person's machine go with them,
// by the names they were sent with, though nobody had sent them before.
let note = new TextEncoder().encode('Remember the milk.')
let sha = await addressOf(note)
let at = await p.dir.at(space)
await p.env.BLOBS.put(attachmentKey(at!, sha), note)
let withFile = await talk(
  'conversation_send',
  { session: started.session, text: 'See the note.', request: 'r9' },
  undefined,
  [{ name: 'Notes.txt', mime: 'text/plain', key: 'any/' + sha, size: 18 }],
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
