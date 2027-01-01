import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { sessionDoc } from './comp.ts'
import { taskDoc } from '../task/comp.ts'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { docDoc } from '../doc/vocab.ts'
import { provenanceDoc } from '../provenance/vocab.ts'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { conversationPage, pageBytes } from './conversation-page.ts'
import { toldRow } from './told.ts'

let vocab = loadVocab([
  kernelDoc,
  docDoc,
  provenanceDoc,
  taskDoc,
  edgeDoc,
  sessionDoc,
  toolsDoc,
], [kernelKeywords, edgeKeywords])
let g = graph({ storage: ram(vocab), vocab })
let task = { entity: { eid: 'task' }, task: {} }
await g.apply([
  task,
  ...Array.from({ length: 12 }, (_, i) => ({
    entity: { eid: `comment-${String(i).padStart(2, '0')}` },
    comment: { target: 'task' },
    doc: { body: i == 11 ? '🦌'.repeat(2000) : String(i) },
    created: { at: '2026-01-01T00:00:00.000Z' },
  })),
  { entity: { eid: 'forked' }, session: {}, fork: { from: 'a2' } },
  {
    entity: { eid: 'fork-line' },
    entry: { session: 'forked', seq: 1 },
    created: { at: '2026-01-06T00:00:00.000Z' },
    sending: { instructions: 'Model context' },
  },
  ...['a', 'b'].flatMap((s) => [
    {
      entity: { eid: s },
      session: {},
      created: { at: `2026-01-01T0${s == 'a' ? 1 : 2}:00:00.000Z` },
    },
    {
      entity: { eid: 'edge-' + s },
      edge: { from: 'task', to: s },
      contains: {},
    },
    ...Array.from({ length: 4 }, (_, i) => ({
      entity: { eid: s + i },
      entry: { session: s, seq: i + 1 },
      created: { at: `2026-01-0${i + 1}T0${s == 'a' ? 1 : 2}:00:00.000Z` },
      content: { body: s == 'b' && i == 3 ? '🦌'.repeat(2000) : s + i },
    })),
  ]),
], { trusted: true, stamp: false })
test('task pages merge sessions newest first and continue under a byte cap', async () => {
  let first = await conversationPage(g, task, { limit: 2, maxBytes: 2048 })
  assert(new TextEncoder().encode(JSON.stringify(first)).length <= 2048)
  assertEquals(first.entries, [])
  assertEquals(first.oversized?.eid, 'b3')
  assertEquals(first.earlier, undefined)
  let full = await conversationPage(g, task, {
    limit: 2,
    maxBytes: first.oversized!.bytes,
  })
  assertEquals(full.entries!.map((b) => b.entity.eid), ['b3'])
  assertEquals(full.earlier, { before: 'b3', count: 7 })
  let next = await conversationPage(g, task, {
    limit: 2,
    before: full.earlier!.before,
    since: '2026-01-03T00:00:00.000Z',
  })
  assertEquals(next.entries!.map((b) => b.entity.eid), ['a3', 'b2'])
  assertEquals(next.earlier, { before: 'b2', count: 1 })
})

test('task comments and sessions are discoverable and page independently', async () => {
  let first = await conversationPage(g, task, { maxBytes: 2048 })
  assertEquals(first.commentsOversized?.eid, 'comment-11')
  let comments = await conversationPage(g, task, {
    section: 'comments',
    limit: 1,
    maxBytes: first.commentsOversized!.bytes,
  })
  assertEquals(comments.comments?.map((b) => b.entity.eid), ['comment-11'])
  assertEquals(comments.earlier, { before: 'comment-11', count: 11 })
  let next = await conversationPage(g, task, {
    section: 'comments',
    limit: 1,
    before: comments.earlier?.before,
  })
  assertEquals(next.comments?.map((b) => b.entity.eid), ['comment-10'])
  let sessions = await conversationPage(g, task, {
    section: 'sessions',
    limit: 1,
  })
  assertEquals(sessions.sessions?.map((b) => b.entity.eid), ['b'])
  assertEquals(sessions.earlier, { before: 'b', count: 1 })
})

test('fork pages keep ancestor history and only include model snapshots on request', async () => {
  let [session] = await g.get(['forked'])
  let first = await conversationPage(g, session, { limit: 1 })
  assertEquals(first.entries!.map((b) => b.entity.eid), ['fork-line'])
  assertEquals(first.entries![0].sending, undefined)
  assertEquals(first.earlier, { before: 'fork-line', count: 3 })
  let next = await conversationPage(g, session, {
    before: first.earlier?.before,
  })
  assertEquals(next.entries!.map((b) => b.entity.eid), ['a2', 'a1', 'a0'])
  let full = await conversationPage(g, session, { limit: 1, context: true })
  assertEquals(full.entries![0].sending, { instructions: 'Model context' })
})

test('a page with context holds each text its asks were sent once, and the names of their tools, within its bytes', async () => {
  let told = toldRow('Be kind. '.repeat(300))
  let offer = 'f'.repeat(64)
  let ask = (n: number) => ({
    entity: { eid: `ask-${n}` },
    entry: { session: 'asking' },
    ask: {},
    sending: { told: told.entity.eid, offer },
    created: { at: `2026-12-01T00:00:0${n}.000Z` },
  })
  await g.apply([
    { entity: { eid: 'asking' }, session: {} },
    told,
    {
      entity: { eid: offer },
      offer: { tools: [{ name: 'app_files', description: 'Long' }] },
    },
    ask(1),
    ask(2),
  ], { trusted: true })
  let [session] = await g.get(['asking'])
  let page = await conversationPage(g, session, { context: true })
  assertEquals(page.entries!.length, 2)
  assertEquals(page.instructions, {
    [told.entity.eid]: 'Be kind. '.repeat(300),
  })
  assertEquals(page.offers, { [offer]: ['app_files'] })
  let plain = await conversationPage(g, session)
  assertEquals([plain.instructions, plain.offers], [undefined, undefined])
  // Too small for the text: it says the size that holds it, and that does.
  let small = await conversationPage(g, session, {
    context: true,
    maxBytes: 2048,
  })
  assertEquals(small.entries, [])
  let { bytes } = small.oversized!
  let fits = await conversationPage(g, session, {
    context: true,
    maxBytes: bytes,
  })
  assert(fits.entries!.length > 0)
  assert(!!fits.instructions && pageBytes(fits) <= bytes)
})
