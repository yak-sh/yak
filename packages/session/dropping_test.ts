// What a drop would leave out is chosen without loading what the lines say.
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { equal, ok, test } from '@yaks/testing'
import { archetypeDoc } from '@yaks/archetype/vocab'
import { contextDoc } from '@yaks/context'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { modelDoc } from '@yaks/model'
import { toolsDoc } from '@yaks/tools/vocab'
import { effectDoc } from '@yaks/effects'
import { mem } from '../sqlite/testing.ts'
import { sessionDoc } from './comp.ts'
import { leaving } from './dropping.ts'
import { sessions } from './plugin.ts'
import { answered } from './pruning.ts'
import { sessionDerived } from './status.ts'

let vocab = loadVocab(
  [
    sessionDoc,
    toolsDoc,
    modelDoc,
    contextDoc,
    effectDoc,
    kernelDoc,
    archetypeDoc,
  ],
  [kernelKeywords],
)
let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
s.install()
let g = graph({ storage: s, vocab, plugins: [sessions()] })

// Calls answered and open, bare and with arguments, an answer that came late,
// reports, and a line the session marked itself.
let seq = 0
let line = (eid: string, comps: object): Bundle => ({
  entity: { eid },
  entry: { session: 's', seq: ++seq },
  ...comps,
})
let LONG = 'v'.repeat(20_000)
let lines = [
  ...Array.from({ length: 20 }, (_, i) => [
    line(`c${i}`, { call: i % 2 ? {} : { args: { text: LONG } } }),
    line(`p${i}`, { tool_progress: { call: `c${i}` } }),
    ...i % 7
      ? [line(`r${i}`, { result: { call: `c${i}`, value: { text: LONG } } })]
      : [],
  ]).flat(),
  line('told', { delivery: {}, content: { body: LONG } }),
  line('worker', { attention: { worker: 's' } }),
  line('person', { attention: {} }),
  line('gone', { delivery: {}, archived: {} }),
  line('marked', { droppable: {}, content: { body: LONG } }),
]
let before = ++seq
lines.push(line('late', { result: { call: 'c0', value: { text: LONG } } }))
await s.tx((tx) => tx.patch([{ entity: { eid: 's' }, session: {} }, ...lines]))

test('a drop picks the lines it would with each read whole, loading none of their words', async () => {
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
  let gone = await leaving(counted, 's', before, () => true)
  equal(
    gone.toSorted(),
    [
      'marked',
      ...answered(lines, before).map((b) => b.entity.eid),
    ].toSorted(),
  )
  ok(gone.includes('c1') && gone.includes('told') && !gone.includes('c0'))
  ok(loaded < LONG.length, `${loaded} characters loaded`)
})
