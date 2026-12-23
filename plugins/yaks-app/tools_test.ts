import { equal, test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import type { Host } from '@yaks/host'
import { slotted } from '@yaks/vocab/tools'
import { runs } from './tools.ts'
import { docs, slots } from './vocab.ts'

let [guide] = loadTools(
  docs,
  runs({} as Host, {
    reach: {
      guide: (uri) => Promise.resolve(`Read from ${uri}`),
      guideSite: { APEX: 'yaks.example' },
    },
  }),
).map((tool) => slotted(tool, slots))

let call = async (page?: string) => {
  let [answer] = await guide.run({
    entity: { eid: '$read' },
    call: { args: { page } },
  }, {} as Graph)
  return (answer.content as { body: string }).body
}

test('guide reads a normalized subject at the host apex', async () => {
  equal(
    await call(' Querying.MD '),
    'Read from https://yaks.example/docs/querying.md',
  )
})

test('guide returns the overview for a missing or unknown subject', async () => {
  equal(await call(), 'Read from https://yaks.example/docs.md')
  let unknown = await call('no-such-page')
  equal(unknown.startsWith('There is no guide page `no-such-page`.'), true)
  equal(unknown.endsWith('\n\nRead from https://yaks.example/docs.md'), true)
})
