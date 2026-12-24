// Exercise the Operator store's indexed search with its ownership rules.
import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { durable } from '../../packages/durable-object/testing.ts'
import { operatorStore } from './operator-store.ts'
import { operatorJump } from '@yaks/operator/operator-jump'
import { conversationTask } from '@yaks/operator/task-rows'
import { chatPath, taskEntityPath } from '@yaks/platform/routes'

let store = await operatorStore(durable())
let space = { slug: 'ada', title: 'Ada Press', eid: mint(), trashed: null }
let person = mint(), other = mint(), task = mint()
let session = mint(),
  repair = mint(),
  line = mint(),
  phrase = mint(),
  anchor = conversationTask(session)
let editor = { person, role: 'editor' } as const
let viewer = { person, role: 'viewer' } as const
let owner = { person: other, role: 'owner' } as const
let jump = (q: string, who: Parameters<typeof operatorJump>[2] = editor) =>
  operatorJump(store, space, who, q)

await store.g.apply([
  { entity: { eid: person }, person: {} },
  { entity: { eid: other }, person: {} },
  {
    entity: { eid: task },
    task: { status: 'done' },
    doc: { title: 'Print the bulletin', body: 'Use pink paper.' },
  },
  {
    entity: { eid: mint() },
    memory: {},
    operator_memory: { person },
    doc: {
      title: 'Printing preferences',
      body: 'The bulletin needs room for weekly reports. '.repeat(12) +
        'Use matching envelopes for letters.',
    },
  },
  {
    entity: { eid: mint() },
    task: {},
    decision: { question: 'Approve printing?' },
    filed: { assignee: person },
  },
  {
    entity: { eid: session },
    session: {},
    operator_session: { person, space: space.eid },
    doc: { title: 'Office supplies' },
  },
  {
    entity: { eid: line },
    entry: { session, seq: 3 },
    content: { body: 'Buy more stationery and supplies' },
  },
  {
    entity: { eid: mint() },
    entry: { session, seq: 4 },
    content: { body: 'Private instruction' },
    prompt: {},
  },
  {
    entity: { eid: phrase },
    entry: { session, seq: 5 },
    content: { body: 'Show all updates for this week.' },
  },
  {
    entity: { eid: mint() },
    entry: { session, seq: 6 },
    content: { body: 'All the updates' },
  },
  {
    entity: { eid: mint() },
    entry: { session, seq: 7 },
    content: { body: 'Updates' },
  },
  {
    entity: { eid: anchor },
    task: {},
    doc: { title: 'Private anchor' },
    $actor: { by: person },
  },
  {
    entity: { eid: mint() },
    edge: { from: anchor, to: session },
    contains: {},
  },
  {
    entity: { eid: repair },
    session: {},
    operator_session: { person, space: space.eid, channel: 'error' },
    doc: { title: 'Hidden repair' },
  },
  {
    entity: { eid: mint() },
    entry: { session: repair, seq: 1 },
    content: { body: 'Hidden stack' },
  },
], { trusted: true })

test('members find a completed task by title prefix, body or number and open its detail', async () => {
  for (let q of ['bull', 'pink paper', 'T-1']) {
    equal((await jump(q, viewer)).map((d) => d.href), [
      taskEntityPath(space.slug, task),
    ])
  }
  equal(await jump('bulletin', { person, role: null }), [])
})

test('viewers can find decisions reserved for them', async () => {
  let found = await jump('Approve', viewer)
  equal(found.map((d) => d.title), ['Approve printing?'])
  equal(found[0].group, 'Decision')
  equal(found[0].subtitle, space.title)
  equal(found[0].fullText, true)
  equal(await jump('Approve', owner), [])
})

test('a conversation title opens the chat and a matching message opens to its line', async () => {
  let chat = chatPath(space.slug, session)
  let titles = await jump('office')
  equal(titles.map((d) => d.href), [chat])
  equal(titles[0].subtitle, space.title)
  equal(titles[0].group, 'Conversation')
  equal(titles[0].fullText, true)
  let [hit] = await jump('stationery')
  equal(hit.href, chat + '?from=2#row-' + line)
  equal(hit.title, 'Office supplies')
  equal(hit.group, 'Conversation')
  equal(hit.fullText, true)
  equal(hit.subtitle, 'Buy more \x01stationery\x02 and supplies')
  equal((await jump('supplies')).map((d) => d.href), [hit.href])
})

test('a private memory shows the late match under its title to its reader', async () => {
  let [hit] = await jump('envel')
  equal(hit.title, 'Printing preferences')
  equal(hit.subtitle, '…Use matching \x01envelopes\x02 for letters.')
  equal(await jump('envel', owner), [])
  equal(await jump('envel', viewer), [])
})

test('quoted words match as one phrase in indexed messages and their excerpts', async () => {
  let q = '"all updates"'
  let [hit, ...more] = await jump(q)
  equal(hit.href, chatPath(space.slug, session) + '?from=4#row-' + phrase)
  equal(hit.subtitle, 'Show \x01all updates\x02 for this week.')
  equal(more, [])
  equal(await jump(q, owner), [])
  equal((await jump('all updates')).map((hit) => hit.rank), [0, 1])
})

test('viewers and other owners cannot find a private conversation', async () => {
  for (let who of [viewer, owner]) {
    equal(await jump('office', who), [])
    equal(await jump('stationery', who), [])
  }
  equal(await jump('anchor', owner), [])
})

test('site search excludes prompts and private repairs, and treats query syntax as words', async () => {
  equal(await jump('instruction'), [])
  equal(await jump('hidden'), [])
  equal(await jump('.task|.entry'), [])
  equal(await jump('"'), [])
})
