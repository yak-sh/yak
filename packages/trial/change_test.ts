// A changed text is tried against the words it replaced, on the cases that
// bear on it, and whoever changed it is told what that did.

import { equal, ok, test } from '@yaks/testing'
import { type Bundle, mint } from '@yaks/graph'
import { latest, trialed } from './change.ts'
import { load } from './round.ts'
import type { Call } from './run.ts'
import { open } from './testing.ts'

let behavior = {
  tools: [],
  require: [{ label: 'read', action: { tool: 'guide' } }],
}

// A persona that contains one document, and a case the document's behavior
// is checked by, passed sixteen times with the persona as worn.
let setup = async (now: string) => {
  let g = await open()
  let [p, doc, said, ...edges] = Array.from({ length: 6 }, () => mint())
  await g.apply([
    { entity: { eid: p }, persona: {}, doc: { title: 'Tester', body: 'Hi.' } },
    { entity: { eid: doc }, doc: { title: 'Guide', body: now } },
    { entity: { eid: edges[0] }, edge: { from: p, to: doc }, contains: {} },
    { entity: { eid: said }, behavior: {}, doc: { title: 'Reads first' } },
  ])
  await load(g, {
    key: 'suite',
    title: 'Suite',
    skill: 'standing',
    output: ['behavior'],
    behavior: true,
    using: { provider: 'codex', model: 'sol' },
    variants: [{ key: 'whole', title: 'Whole', body: 'Read the guide.' }],
    cases: [
      { key: 'reads', title: 'Reads', body: 'Do it.', behavior },
      { key: 'other', title: 'Other', body: 'Do more.', behavior },
    ],
    attempts: ['reads', 'other'].flatMap((kase) =>
      Array.from({ length: 16 }, (_, i) => ({
        key: `${kase}.${i}`,
        case: kase,
        variant: 'whole',
        persona: false,
        run: i + 1,
        output: { behavior: 'pass' },
      }))
    ),
  })
  let kase = (await g.address(['case:standing:reads'])).get(
    'case:standing:reads',
  )!
  await g.apply([
    { entity: { eid: edges[1] }, edge: { from: kase, to: said }, checks: {} },
    { entity: { eid: edges[2] }, edge: { from: doc, to: said }, shapes: {} },
  ])
  let asked: string[] = []
  // An agent reads the guide only where its instructions say to.
  let asking = {
    ask: (c: Call) => {
      let text = c.behavior!.instructions
      asked.push(text)
      return Promise.resolve({
        reply: '',
        cost: 0.01,
        trace: {
          actions: text.includes('Read the guide')
            ? [{ name: 'guide', args: {}, ok: true }]
            : [],
          requests: 1,
        },
      })
    },
  }
  let change = (was: string) => ({
    part: doc,
    comp: 'doc' as const,
    was,
    now,
    tx: 'tx',
    via: 'session',
  })
  return { g, doc, asked, asking, change }
}

test('a change that loses a case it bore is told as hurt, with its cost, to whoever made it', async () => {
  let t = await setup('Go.')
  let o = {
    asking: t.asking,
    cap: 1,
    passes: 3,
    change: t.change('Read the guide.'),
  }
  let ran = await trialed(t.g, t.doc, o)
  ok(ran?.said.includes('hurt: of 1 case that bear'), ran?.said)
  ok(ran?.said.includes('Worse: reads (before 3/3'), ran?.said)
  ok(ran?.said.includes('It spent $0.04'), ran?.said)
  // Only the case its behavior is checked by ran: three passes before, and
  // the new words to their first miss.
  equal(t.asked.length, 4)
  ok(t.asked[0].includes('Hi.'), t.asked[0])
  equal(ran?.tell?.knock as { target: string; about: string }, {
    target: 'session',
    about: t.doc,
  })
  // Run again, it asks nothing more and says the same.
  equal((await trialed(t.g, t.doc, o))?.said, ran?.said)
  equal(t.asked.length, 4)
})

test('a change that keeps its case is no difference, and one that gains it helped', async () => {
  let same = await setup('Read the guide, please.')
  let kept = await trialed(same.g, same.doc, {
    asking: same.asking,
    cap: 1,
    passes: 3,
    change: same.change('Read the guide.'),
  })
  ok(kept?.said.includes('made no difference'), kept?.said)
  let better = await setup('Read the guide.')
  let won = await trialed(better.g, better.doc, {
    asking: better.asking,
    cap: 1,
    passes: 3,
    change: better.change('Go.'),
  })
  ok(won?.said.includes('helped'), won?.said)
})

test('a plan with no room leaves the attempts owed and tells nobody yet', async () => {
  let t = await setup('Go.')
  let full = { ask: () => Promise.resolve({ stop: 'claude has no room' }) }
  let o = { cap: 1, passes: 3, change: t.change('Read the guide.') }
  let ran = await trialed(t.g, t.doc, { ...o, asking: full })
  equal([ran?.waits, ran?.tell], ['claude has no room', undefined])
  let later = await trialed(t.g, t.doc, { ...o, asking: t.asking })
  ok(later?.said.includes('hurt'), later?.said)
})

test('a part no case bears on runs nothing and says so', async () => {
  let t = await setup('Go.')
  let other = mint()
  await t.g.apply([
    { entity: { eid: other }, persona: {}, doc: { title: 'Alone', body: 'B' } },
  ])
  let ran = await trialed(t.g, other, {
    asking: t.asking,
    cap: 1,
    change: { ...t.change('A'), part: other, now: 'B' },
  })
  ok(ran?.said.startsWith('No case bears on'), ran?.said)
  equal(t.asked.length, 0)
})

test('the latest change is the newest words and the ones before them, with who wrote them', async () => {
  let wrote = (tx: string, component: string, value: unknown): Bundle => ({
    entity: { eid: mint() },
    _change: { tx, target: 'doc', component, value },
  })
  let reads = {
    read: () =>
      Promise.resolve([
        wrote('t3', 'doc', { body: 'new' }),
        wrote('t3', 'memory', { at: 'now' }),
        wrote('t2', 'doc', { title: 'Renamed' }),
        wrote('t1', 'doc', { title: 'Doc', body: 'old' }),
      ]),
    get: (eids: string[]) =>
      Promise.resolve(eids.map((eid) => ({
        entity: { eid },
        _tx: { seq: Number(eid.slice(1)), by: 'N-1', via: `S-${eid}` },
      }))),
  }
  equal(await latest(reads as never, 'doc'), {
    part: 'doc',
    comp: 'doc',
    was: 'old',
    now: 'new',
    tx: 't3',
    by: 'N-1',
    via: 'S-t3',
  })
  let once = {
    ...reads,
    read: () => Promise.resolve([wrote('t1', 'doc', { body: 'a' })]),
  }
  equal(await latest(once as never, 'doc'), undefined)
})
