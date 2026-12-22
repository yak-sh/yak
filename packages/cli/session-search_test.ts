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
