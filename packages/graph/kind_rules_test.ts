import { assertEquals } from '@std/assert'
import { loadVocab, rulesIn, type VocabDoc } from '@yaks/vocab'
import { graphTests } from './testing.ts'
import { graph } from './mod.ts'
import { ready, settle } from './declared.ts'
import type { Bundle, Match } from './mod.ts'

let doc: VocabDoc = {
  $defs: {
    design: { component: true },
    proposed: { component: true, properties: { note: { type: 'string' } } },
    shelf: {
      component: true,
      properties: { aisle: { type: 'string' }, bay: { type: 'number' } },
    },
    product: { component: true },
    note: { component: true, properties: { title: { type: 'string' } } },
  },
  kinds: {
    design: { with: { proposed: {} } },
    product: {
      with: { note: true, shelf: { aisle: 'Aisle 9, east', bay: 3 } },
    },
  },
}
let vocab = loadVocab(doc)
// Forty more kinds, each completed with a proposal.
let part = (i: number) =>
  `part${String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26)}`
let parts = Array.from({ length: 40 }, (_, i) => part(i))
let wide = loadVocab([doc, {
  $defs: Object.fromEntries(parts.map((p) => [p, { component: true }])),
  kinds: Object.fromEntries(
    parts.map((p) => [p, { with: { proposed: {} } }]),
  ),
}])
let rules = ready(rulesIn(wide.docs))
await graphTests(async ({ test, store, adapter }) => {
  let wrote = async (b: Record<string, unknown>) => {
    let g = graph({ vocab, storage: await store(vocab), provenance: false })
    return (await g.apply([{ entity: { eid: 'e' }, ...b }]))[0]
  }

  test('a kind write preserves components supplied by the writer', async () => {
    assertEquals(
      (await wrote({ design: {}, proposed: { note: 'mine' } })).proposed,
      {
        note: 'mine',
      },
    )
    // a `true` entry is the writer's: nothing adds a note
    assertEquals((await wrote({ product: {} })).note, undefined)
  })

  // Evaluating plans is optional in the storage contract.
  if (adapter == 'd1') {
    test('a store without bindings preserves the authored kind shape', async () => {
      let design = await wrote({ design: {} })
      assertEquals(design.design, {})
      assertEquals(design.proposed, undefined)
    })
    return
  }
  test("a write of a kind's `is` comes out whole", async () => {
    assertEquals((await wrote({ design: {} })).proposed, {})
    assertEquals((await wrote({ product: {} })).shelf, {
      aisle: 'Aisle 9, east',
      bay: 3,
    })
  })

  let storage = await store(wide)
  // How many plans a batch asks the storage to evaluate.
  let evaluated = async (batch: Bundle[]) => {
    let n = 0
    await storage.tx((tx) =>
      settle(rules, batch, {
        ...tx,
        bindings: (plans: Match[], bundles, covers) => {
          n += plans.length
          return tx.bindings!(plans, bundles, covers)
        },
      }, wide)
    )
    return n
  }

  test('a batch that names no `is` component evaluates no kind rule', async () => {
    assertEquals(
      await evaluated([{ entity: { eid: 'n' }, note: { title: 'x' } }]),
      0,
    )
    assertEquals(
      await evaluated([{ entity: { eid: 'd' }, partab: {} }]) > 0,
      true,
    )
  })
})
