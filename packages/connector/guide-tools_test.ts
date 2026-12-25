import { equal, test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import type { VocabDoc } from '@yaks/vocab'
import { slotted } from '@yaks/vocab/tools'
import { runs } from './guide-tools.ts'
import document from './vocab/guide-tools.vocab.json' with { type: 'json' }
import { guideSlots } from './vocab.ts'

let [guide] = loadTools(
  [document as VocabDoc],
  runs({}, {
    reach: {
      guide: {
        slugs: ['querying'],
        read: (slug) => Promise.resolve(`Read ${slug ?? 'the map'}`),
      },
    },
  }),
).map((tool) =>
  slotted(tool, guideSlots([{ slug: 'querying', brief: 'query lines' }]))
)

let call = async (page?: string) => {
  let [answer] = await guide.run({
    entity: { eid: '$read' },
    call: { args: { page } },
  }, {} as Graph)
  return (answer.content as { body: string }).body
}

test('guide reads a normalized subject', async () => {
  equal(await call(' Querying.MD '), 'Read querying')
})

test('guide returns the overview for a missing or unknown subject', async () => {
  equal(await call(), 'Read the map')
  let unknown = await call('no-such-page')
  equal(unknown.startsWith('There is no guide page `no-such-page`.'), true)
  equal(unknown.endsWith('\n\nRead the map'), true)
})
