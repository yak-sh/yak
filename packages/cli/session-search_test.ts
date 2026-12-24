import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { compose } from './host.ts'

let host = await compose({
  db: ':memory:',
  plugins: ['@yaks/kernel', '@yaks/doc', '@yaks/session'],
}, ['graph'])
let [chatty, brief] = [mint(), mint()]
let said = (session: string, body: string) => ({
  entity: { eid: mint() },
  entry: { session },
  content: { body },
})
await host.graph.apply([
  { entity: { eid: chatty }, session: {}, doc: { title: 'Phones' } },
  { entity: { eid: brief }, session: {} },
  // More entries than the answer holds hits, each ranked above the other's.
  ...[1, 2, 3, 4].map(() => said(chatty, 'telnyx telnyx telnyx')),
  said(brief, 'we also looked at what telnyx charges for a number'),
])
let search = host.tools.find((tool) => tool.name == 'search')!

test('search answers one hit per session, its matching entries under it', async () => {
  let rows = await search.run({
    entity: { eid: mint() },
    call: { args: { words: 'telnyx', limit: 2 } },
  }, host.graph)
  equal(
    rows.map((r) => {
      let hit = r.hit as { parts: { speaker: string }[] }
      return [r.entity.eid, hit.parts.map((p) => p.speaker)]
    }),
    [
      [chatty, ['input', 'input', 'input']],
      [brief, ['input']],
    ],
  )
})

// More matches are weighed than are answered, and a row's text may be
// megabytes, so one that is not answered is never read whole.
test('search reads whole rows only for the hits it answers', async () => {
  await host.graph.apply(
    Array.from({ length: 12 }, (_, i) => ({
      entity: { eid: mint() },
      doc: { title: `Lantern ${i}`, body: 'A lantern by the door.' },
    })),
  )
  let { get } = host.graph
  let whole: string[] = []
  host.graph.get = (eids, comps, opts) => {
    if (!comps || comps.includes('doc')) whole.push(...eids)
    return get(eids, comps, opts)
  }
  try {
    let rows = await search.run({
      entity: { eid: mint() },
      call: { args: { words: 'lantern', limit: 2 } },
    }, host.graph)
    equal(rows.length, 2)
    equal(whole.toSorted(), rows.map((r) => r.entity.eid).toSorted())
  } finally {
    host.graph.get = get
  }
})

// A session's status is read off its whole transcript, and its line says none
// of it.
test('search names a session without computing its status', async () => {
  let { get } = host.graph
  let asked: (string[] | undefined)[] = []
  host.graph.get = (eids, comps, opts) => {
    asked.push(comps)
    return get(eids, comps, opts)
  }
  try {
    let rows = await search.run({
      entity: { eid: mint() },
      call: { args: { words: 'telnyx', limit: 2 } },
    }, host.graph)
    // The titled one reads as the doc it also is.
    equal(rows.map((r) => (r.hit as { kind: string }).kind), [
      'doc',
      'session',
    ])
    equal(asked.filter((comps) => !comps || comps.includes('session')), [])
  } finally {
    host.graph.get = get
  }
})
