// The conversation tools, as a space's Builder answers them: words begun and
// carried on as the person, and read back by them.
import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { agentEid } from '@yaks/platform/instrument'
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
let talk = async (tool: string, args: object, actor?: string) =>
  await (await service.binding.get(space).fetch(
    new Request('https://builder/operator/talk', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-space-eid': space,
        'x-yak-person': person,
        ...actor ? { 'x-yak-actor': actor } : {},
      },
      body: JSON.stringify({ tool, args }),
    }),
  )).json()

let started = await talk('conversation_start', { prompt: 'Hi.', request: 'r1' })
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
