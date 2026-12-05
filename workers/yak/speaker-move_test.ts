import { equal, test } from '@yaks/testing'
import { type Bundle, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { agentEid, UNNAMED } from '@yaks/platform/instrument'
import { conversationTask } from '@yaks/platform/task-rows'
import { operatorMemory } from './operator-testing.ts'
import { SPEAKERS } from './operator-store.ts'
import { BATCH, speakerBackfill } from './speaker-move.ts'

// Conversations outside agents began for a person before their words were
// their own, one more than a batch, beside the person's own words in their
// chat and an agent's words already stamped as its own.
let store = operatorMemory()
let space = mint(), person = mint()
let agent = agentEid(person, UNNAMED), named = agentEid(person, 'yak')
let words = (
  session: string,
  body: string,
  by: string,
  channel = 'connector',
): Bundle => ({
  entity: { eid: mint() },
  entry: { session },
  intake: { source: '' },
  channel: { name: channel },
  content: { body },
  $actor: { by, via: session },
})
let chats = Array.from({ length: BATCH + 1 }, () => mint())
let own = mint()
await store.g.apply([
  ...[...chats, own].map((eid) => ({
    entity: { eid },
    session: { operator: true },
    operator_session: { space, person },
  })),
  ...chats.flatMap((session) => [
    words(session, `Build it (${session}).`, person),
    {
      entity: { eid: conversationTask(session) },
      task: {},
      doc: { title: 'Build it' },
      $actor: { by: person },
    },
  ]),
  words(own, 'My own words.', person, 'chat'),
  words(chats[0], 'Already the agent’s.', named),
], { trusted: true })
let carried = words(chats[1], 'Now discard the draft.', person)
await store.g.apply([carried, {
  entity: { eid: mint() },
  comment: { target: conversationTask(chats[1]) },
  doc: { body: 'Now discard the draft.' },
  $actor: { by: person },
}], { trusted: true })

let receipts = new Map<string, string>()
let marked = {
  ...store,
  marks: {
    get: (key: string) => receipts.get(key),
    set: (key: string, value: string) => void receipts.set(key, value),
  },
}
let batches = 1
while (await speakerBackfill(marked)) batches++
let by = async (q: ReturnType<typeof line>) =>
  (await store.g.read(q)).map((b) => String((b.created as { by: string }).by))
let connector = await by(line`.channel.name=connector .intake ?created`)
let chat = await by(line`.channel.name=chat .intake ?created`)
let tasks = await by(line`.task ?created`)
let comments = await by(line`.comment ?created`)
let again = await speakerBackfill(marked)

test("the connector's words, its chats' tasks and comments become an agent's", () => {
  equal(connector.filter((b) => b == person), [])
  equal(connector.filter((b) => b == named).length, 1)
  equal(connector.filter((b) => b == agent).length, BATCH + 2)
  equal(new Set(tasks), new Set([agent]))
  equal(comments, [agent])
  equal(batches, 2)
})

test("the person's own words stay theirs, and a finished pass is a no-op", () => {
  equal(chat, [person])
  equal(again, false)
  equal(receipts.get(SPEAKERS), 'done')
})
