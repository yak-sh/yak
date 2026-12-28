import { assertEquals } from '@std/assert'
import { loadVocab } from '@yaks/vocab'
import { graphTests } from './testing.ts'
import { graph } from './mod.ts'
import { match, reads, ready, settle } from './declared.ts'
import type { Bundle } from './mod.ts'
import { kitchen, RECIPE } from '../sqlite/testing.ts'

let vocab = loadVocab({
  $defs: {
    input: { component: true, properties: {} },
    other: { component: true, properties: {} },
    output: { component: true, properties: {} },
    doc: { component: true, properties: { title: { type: 'string' } } },
  },
})
let output = (rows: Bundle[]) => rows.some((b) => b.output != null)
let unrelated = Array.from({ length: 1000 }, (_, i) => ({
  name: `unrelated-${i}`,
  match: '.other, +!output',
}))
let rules = ready([...unrelated, { name: 'input', match: '.input, +!output' }])
let recipe = match(
  '.recipe.title=$title .recipe.tags=$tags .recipe.baked=$baked; ' +
    '[.recipe.title=$title .recipe.meta=$meta .recipe.any=$any .recipe.vegan=$vegan]',
)
let ingredients = { entity: { eid: 'r1' }, recipe: RECIPE }

await graphTests(async ({ adapter, test, store }) => {
  // D1 applies the caller's patch without evaluating declared matches.
  let binds = adapter != 'd1'
  let storage = await store(vocab, { number: false })
  await storage.tx((tx) => tx.patch([{ entity: { eid: 'old' }, input: {} }]))
  // Compile outside the measured test, like an already-running frame loop.
  await storage.tx((tx) =>
    settle(rules, [{ entity: { eid: 'warm' }, input: {} }], tx, vocab)
  )

  test('declared rules do not evaluate unrelated plans on a warm batch', async () => {
    let evaluated = 0
    let out = await storage.tx((tx) =>
      settle(
        rules,
        [{ entity: { eid: 'old' }, doc: { title: 'unrelated edit' } }],
        {
          ...tx,
          ...tx.bindings && {
            bindings: (plans, ...args) => {
              evaluated += plans.length
              return tx.bindings!(plans, ...args)
            },
          },
        },
        vocab,
      )
    )
    assertEquals(output(out), binds)
    assertEquals(out.find((b) => b.entity.eid == 'old')?.doc, {
      title: 'unrelated edit',
    })
    // One eligible plan each round (including the quiescence check), not a
    // thousand unrelated queries. Budget the storage door, not elapsed time.
    assertEquals(evaluated, binds ? 2 : 0)
  })

  test('a rule needing two components asks nothing of an entity wearing one', async () => {
    let both = ready([{ name: 'both', match: '.input .other, +!output' }])
    let asked = async (batch: Bundle[]) => {
      let evaluated = 0
      let out = await storage.tx((tx) =>
        settle(both, batch, {
          ...tx,
          ...tx.bindings && {
            bindings: (plans, ...args) => {
              evaluated += plans.length
              return tx.bindings!(plans, ...args)
            },
          },
        }, vocab)
      )
      return { evaluated, output: output(out) }
    }
    assertEquals(
      await asked([
        { entity: { eid: 'old' }, doc: { title: 'one of them' } },
        { entity: { eid: 'apart' }, other: {} },
      ]),
      { evaluated: 0, output: false },
    )
    // One is stored and the other arrives; then both arrive in two patches.
    assertEquals(
      (await asked([{ entity: { eid: 'old' }, other: {} }])).output,
      binds,
    )
    assertEquals(
      (await asked([
        { entity: { eid: 'split' }, input: {} },
        { entity: { eid: 'split' }, other: {} },
      ])).output,
      binds,
    )
  })

  let scenario = async (match: string) =>
    graph({
      vocab,
      storage: await store(vocab, { number: false }),
      provenance: false,
      plugins: [{ name: 'rules', declared: [{ name: 'r', match }] }],
    })
  let joined = await scenario('$a .input; $b !output, +!doc')
  let absent = await scenario('!input, +!output')
  let gone = await scenario('-input, +!output')
  let chained = graph({
    vocab,
    storage: await store(vocab, { number: false }),
    provenance: false,
    plugins: [{
      name: 'rules',
      declared: [
        { name: 'a', match: '.input, +!other' },
        { name: 'b', match: '.other, +!output' },
      ],
    }],
  })
  await joined.apply([{ entity: { eid: 'source' }, input: {}, output: {} }])
  await gone.apply([{ entity: { eid: 'removed' }, input: {}, output: {} }])

  test('an unguarded join pattern can anchor a rule on a different entity', async () => {
    let rows = await joined.apply([{
      entity: { eid: 'target' },
      other: {},
    }])
    assertEquals(
      rows.some((b) => b.entity.eid == 'target' && b.doc != null),
      binds,
    )
  })
  test('absence-only rules remain eligible', async () => {
    assertEquals(
      output(
        await absent.apply([{ entity: { eid: 'absent' }, other: {} }]),
      ),
      binds,
    )
  })
  test('a removed component can select its rule', async () => {
    assertEquals(
      output(
        await gone.apply([{
          entity: { eid: 'removed' },
          input: null,
          output: null,
        }]),
      ),
      binds,
    )
  })
  test('a rule output selects another rule in the same fixpoint', async () => {
    assertEquals(
      output(
        await chained.apply([{ entity: { eid: 'chain' }, input: {} }]),
      ),
      binds,
    )
  })

  let policyAllowed = false
  let policyCalls = 0
  let policyGraph = graph({
    vocab,
    storage: await store(vocab, { number: false }),
    provenance: false,
    plugins: [{
      name: 'rules',
      declared: [...unrelated, { name: 'input', match: '.input, +!output' }],
    }],
    runs: () => {
      policyCalls++
      return policyAllowed
    },
  })
  await policyGraph.apply([{ entity: { eid: 'policy' }, input: {} }])

  test('a changing write policy is checked only on eligible declared rules', async () => {
    policyAllowed = true
    policyCalls = 0
    let rows = await policyGraph.apply([{
      entity: { eid: 'policy, again' },
      input: {},
    }])
    assertEquals(output(rows), binds)
    assertEquals(policyCalls, binds ? 2 : 0)
  })

  for (let pending of [true, false]) {
    let storage = await store(kitchen, { number: false })
    if (!pending) await storage.tx((tx) => tx.patch([ingredients]))
    test(`rule bindings read ${pending ? 'pending' : 'stored'} JSON and booleans at every level`, async () => {
      let result = await storage.tx((tx) =>
        tx.bindings?.(
          [recipe],
          pending ? [ingredients] : [],
          reads(recipe, kitchen),
        )
      )
      if (!binds) {
        assertEquals(result, undefined)
        assertEquals(
          (await storage.get(['r1'])).map((b) => b.recipe),
          pending ? [] : [RECIPE],
        )
        return
      }
      let [[binding]] = result!
      let { title, tags, baked } = RECIPE
      assertEquals(binding.vars, { title, tags, baked })
      assertEquals(binding.collections?.[0].members[0].vars, RECIPE)
    })
  }
})
