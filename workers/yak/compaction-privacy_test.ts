// A conversation's summaries are asked in a session of their own
// (@yaks/session `compactAsk`), holding what was said and the summary of it:
// they are its person's to read, as the conversation is.
import { equal, test } from '@yaks/testing'
import { line } from '@yaks/query'
import type { Bundle, Graph } from '@yaks/graph'
import { seenBy } from '@yaks/platform/operator-access'
import {
  SUMMARIES,
  summaryBackfill,
  worksFor,
} from '@yaks/platform/operator-summary-move'
import { compactAsk, summarizing } from '../../packages/session/compact_ask.ts'
import { durable } from '../../packages/durable-object/testing.ts'
import { operatorMemory } from './operator-testing.ts'
import { operatorStore } from './operator-store.ts'

let id = () => crypto.randomUUID()
let [space, ada, bea] = [id(), id(), id()]

// Ada's conversation, a helper of it, and one line of each.
let talk = () => {
  let root = id(), helper = id(), said = id(), asked = id()
  let rows: Bundle[] = [
    { entity: { eid: space } },
    ...[ada, bea].map((eid) => ({ entity: { eid }, person: {} })),
    {
      entity: { eid: root },
      session: {},
      operator_session: { person: ada, space },
    },
    { entity: { eid: helper }, session: {}, spawned: { parent: root } },
    ...[[said, root], [asked, helper]].map(([eid, session]) => ({
      entity: { eid },
      entry: { session },
      content: { body: 'secret words' },
    })),
  ]
  return { root, helper, said, asked, rows }
}
let summarize = (
  g: Graph,
  session: string,
  source: string,
  whose?: { person?: string },
) =>
  compactAsk(
    g,
    session,
    source,
    {
      name: 'small',
      model: () =>
        Promise.resolve({
          id: 'r',
          model: 'small',
          items: [{ kind: 'assistant', text: 'secret summary' }],
        }),
    },
    {
      model: 'small',
      items: [{ kind: 'user', text: 'secret words' }],
      tools: [],
    },
    whose,
  )
let lines = async (g: Graph, session: string) => [
  session,
  ...(await g.read(line`.entry.session=${session}&.fields=entity.eid`))
    .map((b) => b.entity.eid),
]
type Kept = Parameters<typeof seenBy>[0]
let reads = async (s: Kept, eids: string[]) =>
  await Promise.all(
    ([[ada, true], [bea, true], [bea, false]] as const).map(
      async ([person, member]) =>
        (await seenBy(s, { person, member }).get(eids, ['content'])).length,
    ),
  )

let fresh = operatorMemory(), a = talk()
await fresh.g.apply(a.rows, { trusted: true })
test('what a conversation’s summary was asked with is its person’s alone', async () => {
  for (let [session, source] of [[a.root, a.said], [a.helper, a.asked]]) {
    await summarize(fresh.g, session, source, {
      person: await worksFor(fresh.g, session),
    })
    let eids = await lines(fresh.g, summarizing(session))
    equal(eids.length, 4)
    equal(await reads(fresh, eids), [4, 0, 0])
  }
})

let nameless = operatorMemory(), c = talk()
await nameless.g.apply(c.rows, { trusted: true })
test('a summary whose conversation names nobody is nobody’s to read', async () => {
  await summarize(nameless.g, c.root, c.said, {})
  let eids = await lines(nameless.g, summarizing(c.root))
  equal(await reads(nameless, eids), [0, 0, 0])
})

let old = await operatorStore(durable()), b = talk(), lost = talk()
let run = id(), told = id()
await old.g.apply([
  ...b.rows,
  ...lost.rows,
  // A run on a person's own machine, the space's work: its call was not kept.
  { entity: { eid: run }, session: { source: id() } },
  {
    entity: { eid: told },
    entry: { session: run },
    content: { body: 'do the task' },
  },
], { trusted: true })
// As they were kept before they named anyone.
await summarize(old.g, b.root, b.said)
await summarize(old.g, b.helper, b.asked)
await summarize(old.g, lost.root, lost.said)
await old.g.apply([{ entity: { eid: lost.said }, $delete: true }], {
  trusted: true,
})
test('summaries kept with no owner are hidden, then their person’s once the pass names them', async () => {
  old.marks!.del(SUMMARIES)
  let mine = [
    ...await lines(old.g, summarizing(b.root)),
    ...await lines(old.g, summarizing(b.helper)),
  ]
  let gone = await lines(old.g, summarizing(lost.root))
  equal(mine.length, 8)
  equal(await reads(old, [...mine, ...gone]), [0, 0, 0])
  // Stopped before its first write, it goes on from where it was.
  equal(await summaryBackfill({ ...old, waiting: () => 1 }), true)
  equal(await reads(old, [...mine, ...gone]), [0, 0, 0])
  while (await summaryBackfill(old));
  equal(old.marks!.get(SUMMARIES), 'done')
  equal(await reads(old, mine), [8, 0, 0])
  equal(await reads(old, gone), [0, 0, 0])
  equal(await reads(old, [run, told]), [2, 2, 0])
})
