// A comment the host's person wrote reaches the session it is owed to with
// what they said before on its subject; anyone else's comment arrives alone.

import { whole } from '@yaks/query'
import { graph } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { equal, test } from '@yaks/testing'
import { feed, heard, input } from './bus.ts'
import { sessionDoc } from './comp.ts'
import { sessions } from './plugin.ts'
import { recall } from './recall.ts'
import { statusComputed } from './status.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  mailDoc,
  notifyDoc,
  sessionDoc,
  toolsDoc,
])
let comment = (eid: string, target: string, by: string, body: string) => ({
  entity: { eid },
  comment: { target },
  doc: { body },
  created: { by, at: '2026-02-01T00:00:00Z' },
})
let seen = async () => {
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: statusComputed }),
    plugins: [sessions()],
  })
  await g.apply([
    { entity: { eid: 'ada' }, doc: { title: 'Ada' } },
    { entity: { eid: 'bob' }, doc: { title: 'Bob' } },
    { entity: { eid: 'native' }, session: { id: 'native' } },
    { entity: { eid: 'outside' }, session: { id: 'outside' } },
    {
      entity: { eid: 'start' },
      entry: { session: 'native' },
      content: { body: 'start' },
      using: {},
    },
    {
      entity: { eid: 'old' },
      entry: { session: 'outside' },
      content: { body: 'keep attachments immutable' },
      created: { by: 'ada', at: '2026-01-01T00:00:00Z' },
    },
    { entity: { eid: 'page' }, claim: { session: 'native' } },
    { entity: { eid: 'sheet' }, claim: { session: 'outside' } },
    comment('hers', 'page', 'ada', 'are attachment files still immutable?'),
    comment('other', 'page', 'bob', 'are attachment files still immutable?'),
    comment('again', 'sheet', 'ada', 'and the attachment files here?'),
  ], { trusted: true })
  let asked: string[] = []
  let host = {
    graph: g,
    config: { person: 'ada' },
    meaning: (words: string) => {
      asked.push(words)
      return Promise.resolve([{ entity: 'old', similarity: .9, excerpt: '' }])
    },
  }
  await feed(g, undefined, recall(host).beside)
  let body = async (item: string) => {
    let [said] = await g.get([input('native', item, '').entity.eid])
    return String((said?.content as { body?: string })?.body ?? '')
  }
  let hook = await heard(host, { session_id: 'outside' }) as {
    hookSpecificOutput?: { additionalContext: string }
  }
  let words = 'are attachment files still immutable?'
  let now = '2026-03-01T00:00:00Z'
  // A ranking that keeps, as the host's does, to the rows it is asked within.
  let within = {
    ...host,
    meaning: async (_: string, o: { within?: string } = {}) =>
      (await g.read(whole(o.within!))).map((b) => ({
        entity: b.entity.eid,
        similarity: .9,
        excerpt: '',
      })),
  }
  return {
    elsewhere: await recall(within).said(words, now, { session: 'native' }),
    within: await recall(within).said(words, now, { session: 'outside' }),
    hers: await body('hers'),
    other: await body('other'),
    hook: hook.hookSpecificOutput?.additionalContext ?? '',
    asked,
  }
}
let saw = await seen()
let EARLIER = '· 2026-01-01 · "keep attachments immutable"'

test("a native session's input carries what the person said before under their comment", () => {
  equal(saw.hers.includes('are attachment files still immutable?'), true)
  equal(saw.hers.includes(EARLIER), true)
})
test("another writer's comment arrives without the person's history", () => {
  equal(saw.other.includes('are attachment files still immutable?'), true)
  equal(saw.other.includes('Earlier words'), false)
})
test('the hook door sets it under a comment owed to an outside session', () => {
  equal(saw.hook.includes('and the attachment files here?'), true)
  equal(saw.hook.includes(EARLIER), true)
})
test('the recall is asked with the comment as it was written', () => {
  equal(saw.asked.includes('are attachment files still immutable?'), true)
})
test('a recall for a session leaves out what its model still has in front of it', () => {
  equal(saw.elsewhere.includes(EARLIER), true)
  equal(saw.within.includes(EARLIER), false)
})

test('a run’s report signed as the person is not recalled as their words', async () => {
  let asked: string[] = []
  let { beside } = recall({
    graph: graph({ vocab, storage: ram(vocab) }),
    config: { person: 'ada' },
    meaning: (words: string) => {
      asked.push(words)
      return Promise.resolve([{ entity: 'old', similarity: 0, excerpt: '' }])
    },
  })
  let report = comment(
    'report',
    'page',
    'ada',
    'attachment files are immutable',
  )
  let owed = [{
    item: { ...report, knock: { target: 'outside', outcome: 'settled' } },
    line: 'report',
  }]
  equal(await beside(owed), owed)
  equal(asked, [])
  await beside([{ item: report, line: 'comment' }])
  equal(asked.includes('attachment files are immutable'), true)
})

let history = graph({ vocab, storage: ram(vocab) })
let fact = 'Aster is being sunsetted after the acquisition.'
await history.apply([
  { entity: { eid: 'ada' }, doc: { title: 'Ada' } },
  { entity: { eid: 'bob' }, doc: { title: 'Bob' } },
  { entity: { eid: 'old' }, session: { id: 'old' } },
  { entity: { eid: 'current' }, session: { id: 'current' } },
  ...[
    ['fact', 'ada', 'old', '2026-01-01', fact],
    ['other', 'bob', 'old', '2026-01-01', 'Aster was sunsetted yesterday.'],
    ['future', 'ada', 'old', '2026-03-01', 'Aster sunsetted today.'],
    ['seen', 'ada', 'current', '2026-01-01', 'Aster is being sunsetted.'],
    ['different', 'ada', 'old', '2026-01-01', 'Birch is being sunsetted.'],
  ].map(([eid, by, session, date, body]) => ({
    entity: { eid },
    entry: { session },
    content: { body },
    created: { by, at: `${date}T00:00:00Z` },
  })),
], { trusted: true })

test('prompt recall quotes the named premise even when semantic recall is still pending', async () => {
  let from = recall({
    graph: history,
    config: { person: 'ada' },
    meaning: () => new Promise(() => {}),
  }, 0)
  let found = await from.said(
    'If `Aster` is EOL, should we switch to Cedar?',
    '2026-02-01T00:00:00Z',
    { session: 'current' },
  )
  equal(found.split('\n').slice(1), [`#fact · 2026-01-01 · "${fact}"`])
})

test('a recall whose own reads stall answers within its wait, and reports it', async () => {
  let reported: unknown[] = []
  let stalled = { ...history, address: () => new Promise<never>(() => {}) }
  let from = recall({
    graph: stalled as typeof history,
    config: { person: 'ada' },
    meaning: () => Promise.resolve([]),
    report: (error: unknown) => void reported.push(error),
  }, 30)
  let begun = Date.now()
  let answer = await from.detailed(
    'Is Aster sunsetted?',
    '2026-02-01T00:00:00Z',
  )
  equal(Date.now() - begun < 500, true)
  equal(answer.text, '')
  equal(
    reported.map((e) => (e as Error).message),
    ['Recall setup timed out after 30 ms'],
  )
})
