// A chat's closing notice says what was asked and answered, and loads none of
// what the chat's tools were given or returned.
import { equal, ok, test } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { loadVocab } from '@yaks/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { kernelDoc } from '@yaks/kernel'
import { mem } from '../sqlite/testing.ts'
import { deliverChild } from './children.ts'
import { sessionDoc } from './comp.ts'
import { sessionDerived } from './status.ts'

let vocab = loadVocab([kernelDoc, provenanceDoc, sessionDoc, toolsDoc])
let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
s.install()
let g = graph({ storage: s, vocab })
let LONG = 'v'.repeat(20_000)
let seq = 0
let line = (comps: object): Bundle => ({
  entity: { eid: `chat:${++seq}` },
  entry: { session: 'chat', seq },
  ...comps,
})
await g.apply([
  { entity: { eid: 'top' }, session: { id: 'top' } },
  {
    entity: { eid: 'chat' },
    session: { id: 'chat' },
    spawned: { parent: 'top', notice: true, quiet: 0 },
  },
  line({ content: { body: 'Look into it.' } }),
  ...Array.from({ length: 10 }, () => {
    let call = line({ call: { name: 'look', args: { text: LONG } } })
    return [
      call,
      line({
        result: { call: call.entity.eid, value: { text: LONG } },
        content: { body: LONG },
      }),
    ]
  }).flat(),
  line({ notice: {}, delivery: {}, content: { body: 'A helper looked.' } }),
  line({ output: {}, content: { body: 'It is fine.' } }),
], { trusted: true })

test('a closing notice says what was asked and answered without loading tool results', async () => {
  let loaded = 0
  let read = g.read.bind(g) as (...a: unknown[]) => Promise<Bundle[]>
  let counted = {
    ...g,
    read: async (...a: unknown[]) => {
      let found = await read(...a)
      loaded += JSON.stringify(found).length
      return found
    },
  } as typeof g
  await deliverChild(counted, 'chat', Date.now())
  let [told] = await g.read('.delivery&.entry.session=top&?content')
  let body = String((told.content as Comp).body)
  equal(
    ['Look into it.', 'It is fine.', 'A helper looked.'].map((w) =>
      body.includes(w)
    ),
    [true, true, true],
  )
  ok(!body.includes(LONG))
  ok(loaded < LONG.length, `${loaded} characters loaded`)
})
