// A projection wider than a row reads whole on an engine that returns at most
// 100 columns, as a Durable Object's does: the platform's admin read of a
// space's every property stopped when its vocabulary grew a hundredth.
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { bounded, seed } from './testing.ts'

// Four components of thirty texts, one of every other kind, and one no
// entity wears.
let comps = ['w0', 'w1', 'w2', 'w3']
let texts = Array.from({ length: 30 }, (_, i) => `p${i}`)
let vocab = loadVocab({
  $defs: {
    ...Object.fromEntries(comps.map((c) => [c, {
      component: true,
      properties: Object.fromEntries(texts.map((p) => [p, { type: 'string' }])),
    }])),
    odd: {
      component: true,
      properties: {
        count: { type: 'number' },
        flag: { type: 'boolean' },
        data: { type: 'object' },
        bytes: { type: 'string', contentEncoding: 'base64' },
      },
    },
    unworn: { component: true, properties: { note: { type: 'string' } } },
  },
})
let bundle: Record<string, Record<string, unknown>> = {
  ...Object.fromEntries(comps.map((c) => [
    c,
    Object.fromEntries(texts.map((p) => [p, `it's ${c}.${p}`])),
  ])),
  odd: {
    count: 0.1 + 0.2,
    flag: false,
    data: { list: [1, 'two'] },
    bytes: Uint8Array.of(0, 255, 7),
  },
}
let s = storage(bounded({ column: 100, functionArg: 127 }), vocab)
s.install()
seed(s, [{ entity: { eid: 'a' }, ...bundle }])

let columns = (comps: string[]) =>
  Object.fromEntries(
    comps.flatMap((c) =>
      Object.entries(bundle[c]).map(([p, v]) => [`${c}.${p}`, v])
    ),
  )
// The row a projection of `comps`' every property, and `more`, reads.
let row = (comps: string[], more: string[] = []) =>
  s.rows(`.odd&.fields=${[...Object.keys(columns(comps)), ...more]}`)[0]

test('a projection wider than a row reads every column it names', () => {
  equal(row([...comps, 'odd'], ['unworn.note']), {
    eid: 'a',
    ...columns([...comps, 'odd']),
    'unworn.note': null,
  })
})

test('a narrow projection reads as it did', () => {
  equal(row(['w0', 'odd']), { eid: 'a', ...columns(['w0', 'odd']) })
})
