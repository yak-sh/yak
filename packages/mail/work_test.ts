// A letter that reaches a project waits on its board as a task until a reply
// goes out, the way a bug's task waits until the bug is fixed.

import { equal, test } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { effects as registry } from '@yaks/effects'
import { edgeDoc, edgeEid, edgeKeywords, link } from '@yaks/edge'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { docDoc, docs } from '@yaks/doc'
import { taskDoc } from '@yaks/task'
import { projectDoc } from '@yaks/project'
import { line } from '@yaks/query'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { mailDoc } from './comp.ts'
import { notifyDoc } from '@yaks/notify'
import { mailbox } from './plugin.ts'
import { stash } from './stash.ts'
import { effects } from './effects.ts'
import { taskEid, waitingThreads } from './work.ts'

let pick = (doc: VocabDoc, ...names: string[]): VocabDoc => ({
  $defs: Object.fromEntries(names.map((name) => [name, doc.$defs![name]])),
})
let vocab = loadVocab([
  pick(
    kernelDoc,
    'entity',
    'completed',
    'cancelled',
    'about',
    'archived',
    'comment',
  ),
  edgeDoc,
  pick(docDoc, 'doc'),
  pick(taskDoc, 'task'),
  pick(projectDoc, 'project', 'filed'),
  pick(notifyDoc, 'knock'),
  mailDoc,
  {
    $defs: {
      created: {
        component: true,
        type: 'object',
        properties: {
          at: { type: 'string', format: 'date-time', stamped: true },
          by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
          via: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
        },
      },
    },
  },
], [kernelKeywords, edgeKeywords])

// A box: the platform's project, its address filed under it, a project that
// wears its own address, and a person who writes in. Assembly and seed data
// are the fixture, outside each timed behavior; the tests keep apart by their
// own letters.
let box = async () => {
  let fx = registry(vocab, { write: (b) => g.apply(b, { trusted: true }) })
  fx.handle(effects({ vocab }, { sender: { via: 'stash' } }))
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [
      fx,
      docs(),
      mailbox({ domain: 'books.example', sender: stash(), effects: fx }),
    ],
  })
  await g.apply([
    { entity: { eid: 'platform' }, project: {} },
    {
      entity: { eid: 'hello' },
      email: { address: 'hello@books.example' },
      filed: { project: 'platform' },
    },
    {
      entity: { eid: 'venture' },
      project: {},
      email: { address: 'venture@books.example' },
    },
    { entity: { eid: 'ana' }, email: { address: 'ana@else.example' } },
  ], { trusted: true })
  return g
}
let arrive = (eid: string, target: string): Bundle => ({
  entity: { eid },
  doc: { title: 'feedback: the page is blank', body: 'Nothing loads.' },
  mail: { from: 'ana@else.example', target },
})
let g = await box()
let get = async (eid: string) => (await g.get([eid]))[0] as Bundle | undefined
let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp

// What arrives, and the one reply that goes out, written once; each test
// reads what the effects made of it.
await g.apply([
  arrive('a1', 'hello'),
  arrive('b1', 'venture'),
  arrive('c1', 'ana'),
  { ...arrive('c2', 'hello'), deliver: { to: 'ana' } },
  arrive('d1', 'hello'),
  arrive('e1', 'hello'),
  arrive('f1', 'hello'),
  {
    ...arrive('i1', 'hello'),
    mail: {
      from: 'ana@else.example',
      reply_address: 'noreply@else.example',
      target: 'hello',
    },
  },
], { trusted: true })
await g.apply([{
  entity: { eid: 'd2' },
  doc: { title: 'Re: feedback', body: 'Fixed.' },
  mail: { from: 'hello@books.example', reply_to: 'd1' },
  deliver: { to: 'ana' },
}, {
  entity: { eid: 'e2' },
  doc: { title: 'About your feedback', body: 'Fixed.' },
  mail: { from: 'hello@books.example', target: 'e1' },
  deliver: { to: 'ana' },
}], { trusted: true })
await g.apply([{
  entity: { eid: taskEid('f1') },
  cancelled: { by: 'platform' },
}], { trusted: true })

test('a letter to an address filed under a project files a task there', async () => {
  let task = await get(taskEid('a1'))
  equal(comp(task, 'filed').project, 'platform')
  equal(
    comp(task, 'doc').title,
    'Letter from ana@else.example: feedback: the page is blank',
  )
  equal(!!(await get(edgeEid(taskEid('a1'), 'about', 'a1')))?.about, true)
  equal(!!task?.completed, false)
})

test('a letter to a project wearing its own address files a task there', async () => {
  equal(comp(await get(taskEid('b1')), 'filed').project, 'venture')
})

test('a letter reaching no project, or one going out, files nothing', async () => {
  equal(await get(taskEid('c1')), undefined)
  equal(await get(taskEid('c2')), undefined)
})

test('a letter nobody can answer files no task', async () => {
  equal(await get(taskEid('i1')), undefined)
})

test('a delivered reply, or a letter sent about it, completes its task', async () => {
  equal(!!(await get(taskEid('d1')))?.completed, true)
  equal(!!(await get(taskEid('e1')))?.completed, true)
})

test("cancelling a letter's task archives the letter as the canceller", async () => {
  let archived = comp(await get('f1'), 'archived')
  equal(archived.by, 'platform')
  equal(archived.at, comp(await get(taskEid('f1')), 'cancelled').at)
  equal(!!(await get('a1'))?.archived, false)
})

let bug = 'f6fb64ae-cf32-8447-aab6-c87cbe042147'
let known = '0b8f5a52-6f0e-4d3b-9c1a-2f6d8b0e5a13'
let report = (eid: string, about: string): Bundle => ({
  ...arrive(eid, 'hello'),
  doc: {
    title: 'feedback: a fault',
    body: `It broke.\n\nAbout: ${about}\n\n—`,
  },
})
await g.apply([
  { entity: { eid: 'fix' }, task: {} },
  link('fix', 'about', known),
], { trusted: true })
await g.apply([report('g1', bug)], { trusted: true })
await g.apply([report('g2', bug), report('h1', known)], { trusted: true })
let about = async (task: string, to: string) =>
  !!(await get(edgeEid(task, 'about', to)))?.about

test('a letter that names a bug files a task about both', async () => {
  equal(await about(taskEid('g1'), 'g1'), true)
  equal(await about(taskEid('g1'), bug), true)
})

test('a letter naming what an open task is about joins that task', async () => {
  for (let [letter, task] of [['h1', 'fix'], ['g2', taskEid('g1')]]) {
    equal(await get(taskEid(letter)), undefined)
    equal(await about(task, letter), true)
    let said = (await g.read(line`.comment.target=${task}&*`))
      .filter((c) => String(comp(c, 'doc').body).includes(`show ${letter}\``))
    equal(said.length, 1)
    equal(String(comp(said[0], 'doc').body).includes(letter), true)
    equal(comp(said[0], 'knock').target, task)
  }
})

let thread = '4c1de0b7-52a4-4f0e-8d63-7a90b1c2d3e4'
let support = (eid: string, from: string, more = {}): Bundle => ({
  entity: { eid },
  doc: {
    title: 'feedback',
    body: `It broke.\n\nAbout: ${known}\n\n—\nthread \`${thread}\`\nmore`,
  },
  mail: {
    from,
    to: 'hello@books.example',
    target: 'hello',
    verified: true,
    ...more,
  },
})
await g.apply([
  support('j1', 'app@books.example'),
  support('j2', 'ana@else.example'),
], { trusted: true })
let threads = await waitingThreads(g, vocab, 'fix')
await g.apply([{ entity: { eid: 'j1' }, archived: {} }], { trusted: true })
let after = await waitingThreads(g, vocab, 'fix')

test("a task's waiting threads are those the platform's own letters name, until archived", () => {
  equal([threads, after], [[thread], []])
})

test('a letter joining a task tells its holder the thread to answer', async () => {
  let said = await g.read(line`.comment.target=fix&*`)
  let naming = said.filter((c) => String(comp(c, 'doc').body).includes(thread))
  equal(naming.length, 1)
  equal(comp(naming[0], 'knock').target, 'fix')
})

await g.apply([
  { entity: { eid: 'writer' }, doc: { title: 'a session' } },
  {
    entity: { eid: 'k1' },
    doc: { title: 'Hello', body: 'Hi.' },
    mail: { from: 'hello@books.example', to: 'ana@else.example' },
    deliver: { to: 'ana', accepted: '2026-12-30T15:00:00.000Z' },
    $actor: { by: 'platform', via: 'writer' },
  },
], { trusted: true })
await g.apply([{
  entity: { eid: 'k1' },
  delivered: null,
  bounced: { at: '2026-12-30T15:01:00.000Z', reason: 'Refused.' },
}], { trusted: true })

test('whoever wrote a letter that bounced is knocked with why', async () => {
  let knocks = await g.read(line`.knock.about=k1&*`)
  equal(knocks.map((k) => comp(k, 'knock').target), ['writer'])
  let body = String(comp(knocks[0], 'doc').body)
  equal(
    body,
    'Your letter to ana@else.example, “Hello”, did not arrive. Refused.',
  )
})
