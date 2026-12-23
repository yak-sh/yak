// A runner's own id is resolved to its session without reading the session:
// a whole one computes its status from its transcript, half a second on one of
// 127,823 entries (bug 8276600f).
import { equal, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { sessionDoc } from './comp.ts'
import { runners } from './who.ts'

let vocab = loadVocab([kernelDoc, sessionDoc], [kernelKeywords])
let store = ram(vocab)
await graph({ storage: store, vocab }).apply([
  { entity: { eid: 's1' }, session: { id: 'theirs' } },
])

test('a runner id names its session, read without its components', async () => {
  let read: Bundle[] = []
  let found = await runners(
    {
      read: async (...asked: Parameters<typeof store.read>) => {
        let rows = await store.read(...asked)
        read.push(...rows)
        return rows
      },
    } as unknown as Parameters<typeof runners>[0],
    ['theirs', 'nobody'],
  )
  equal([...found], [['theirs', 's1']])
  equal(read.map((b) => Object.keys(b)), [['entity']])
})
