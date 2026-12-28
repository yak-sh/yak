// A bundle joined to several others costs what they hold, never their product.
import { equal, ok, test } from '@yaks/testing'
import { batch } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let text = { type: 'string' } as const
let vocab = loadVocab({
  $defs: {
    session: { component: true, properties: { name: text } },
    entry: {
      component: true,
      properties: { session: { type: 'string', ref: 'entity' } },
    },
    ask: { component: true, properties: { to: text } },
    content: { component: true, properties: { body: text } },
  },
})
let line = '$s .session; .entry.session=$s .ask; .entry.session=$s .content'

// A session's row, its asks and its contents, `n` of each, and the steps each
// bundle took.
let cost = (n: number): number[] => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab)
  s.install()
  s.tx((tx) =>
    tx.patch([
      { entity: { eid: 's' }, session: { name: 's' } },
      { entity: { eid: 'empty' }, session: { name: 'empty' } },
      ...Array.from({ length: n }, (_, i) => [
        { entity: { eid: `a${i}` }, entry: { session: 's' }, ask: { to: 'm' } },
        {
          entity: { eid: `c${i}` },
          entry: { session: 's' },
          content: { body: 'b' },
        },
      ]).flat(),
    ])
  )
  return batch(line).map((query, i) => {
    let before = steps()
    equal(s.rows(query).length, i ? n : 1)
    return steps() - before
  })
}

test('a batch of three bundles grows with its rows, not their product', () => {
  let few = cost(100), many = cost(400)
  for (let i of few.keys()) {
    ok(many[i] < few[i] * 6, `bundle ${i + 1}: ${few[i]} to ${many[i]} steps`)
  }
})
