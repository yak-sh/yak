// A property declared as JSON carries its typed value through graph reads.
import { assertEquals } from '@std/assert'
import { parse } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { throws } from '@yaks/testing'
import { kitchen, PROJECTED, PROJECTED_ROW, RECIPE } from '../sqlite/testing.ts'
import { graph } from './graph.ts'
import { graphTests } from './testing.ts'

let vocab = loadVocab({
  $defs: {
    record: {
      component: true,
      properties: {
        object: { type: 'object' },
        array: { type: 'array' },
        union: { type: ['string', 'number', 'object'] },
      },
    },
    link: {
      component: true,
      properties: { target: { type: 'string', ref: 'record' } },
    },
  },
})
let value = {
  object: { title: 'Label', nested: [null, true, { n: 3 }] },
  array: [{ name: 'one' }, 'two', 3],
  union: '"quoted"',
}
await graphTests(async ({ test, store }) => {
  let s = await store(vocab)
  await s.tx((tx) =>
    tx.patch([
      { entity: { eid: 'value' }, record: value },
      { entity: { eid: 'empty' }, record: {} },
      { entity: { eid: 'link' }, link: { target: 'value' } },
      { entity: { eid: 'unset' }, link: {} },
    ])
  )
  let fields = '.fields=record.object,record.array,record.union'
  let projected = {
    eid: 'value',
    'record.object': value.object,
    'record.array': value.array,
    'record.union': value.union,
  }
  let direct = parse(`.entity.eid=value ${fields}`)
  let page = parse(`.entity.eid=value ${fields} .limit=1`)
  let reference = parse(
    '.link .fields=link.target.record.object,link.target.record.union',
  )
  let absent = parse(`.entity.eid=empty ${fields}`)
  test('direct JSON projections return objects, arrays and union scalars', async () =>
    assertEquals(await s.rows(direct), [projected]))
  test('a limited JSON projection keeps the same typed values', async () =>
    assertEquals(await s.rows(page), [projected]))
  test('JSON projections follow references and retain missing values', async () =>
    assertEquals(
      await s.rows(reference),
      [
        {
          eid: 'link',
          'link.target.record.object': value.object,
          'link.target.record.union': value.union,
        },
        {
          eid: 'unset',
          'link.target.record.object': null,
          'link.target.record.union': null,
        },
      ],
    ))
  test('a projected absent JSON property answers null', async () =>
    assertEquals(await s.rows(absent), [{
      eid: 'empty',
      'record.object': null,
      'record.array': null,
      'record.union': null,
    }]))
  for (
    let q of ['.record.object=x', '.order=record.object', '.tally=record.array']
  ) {
    let query = parse(q)
    test(`JSON scalar directives still refuse ${q}`, async () =>
      await throws(() => s.rows(query), 'holds a JSON value'))
  }

  let recipe = { entity: { eid: 'r1' }, recipe: RECIPE }
  let cooked = await store(kitchen)
  await cooked.tx((tx) => tx.patch([recipe]))

  test('JSON objects and arrays read as the values written inside and outside a transaction', async () => {
    let [read] = await cooked.read('.recipe')
    let [got] = await cooked.get(['r1'])
    let [within] = await cooked.tx((tx) => tx.get(['r1']))
    let [whole] = await cooked.tx((tx) => (tx.whole ?? tx.read)('.recipe'))
    assertEquals([read.recipe, got.recipe, within.recipe, whole.recipe], [
      RECIPE,
      RECIPE,
      RECIPE,
      RECIPE,
    ])
  })

  test('a boolean projection returns true and false', async () => {
    assertEquals(await cooked.rows(PROJECTED), [PROJECTED_ROW])
  })

  test('a JSON property answers presence and refuses a scalar predicate', async () => {
    assertEquals((await cooked.read('.recipe.tags')).map((b) => b.entity.eid), [
      'r1',
    ])
    await throws(() => cooked.read('.recipe.tags=sweet'), 'holds a JSON value')
  })

  let changed = await store(kitchen)
  await changed.tx((tx) => tx.patch([recipe]))
  test('a patch replaces a JSON value and a null patch clears it', async () => {
    await changed.tx((tx) =>
      tx.patch([{ entity: { eid: 'r1' }, recipe: { tags: [], meta: null } }])
    )
    let { meta: _meta, ...rest } = RECIPE
    assertEquals((await changed.tx((tx) => tx.get(['r1'])))[0].recipe, {
      ...rest,
      tags: [],
    })
  })

  let g = graph({ storage: await store(kitchen), vocab: kitchen })
  test('graph admission casts strings and validates the declared JSON type', async () => {
    let [out] = await g.apply([{
      entity: { eid: 'r1' },
      recipe: { title: 5 },
    }])
    assertEquals(out.recipe, { title: '5' })
    assertEquals((await g.read('.recipe'))[0].recipe, { title: '5' })
    await throws(
      () => g.apply([{ entity: { eid: 'r1' }, recipe: { tags: { a: 1 } } }]),
      'recipe.tags is an array',
    )
  })

  let sparse = await store(kitchen)
  await sparse.tx((tx) =>
    tx.patch([
      {
        entity: { eid: 'sparse' },
        recipe: { title: '', meta: { missing: null } },
      },
      { entity: { eid: 'cleared' }, recipe: { title: 'old' } },
      { entity: { eid: 'cleared' }, recipe: { title: null } },
    ])
  )
  test('component reads omit never-set properties and keep values and JSON nulls', async () => {
    let expected = { title: '', meta: { missing: null } }
    assertEquals((await sparse.get(['sparse']))[0].recipe, expected)
    assertEquals(
      (await sparse.read('.recipe .entity.eid=sparse'))[0].recipe,
      expected,
    )
  })

  test('a cleared component property is absent', async () => {
    assertEquals((await sparse.get(['cleared']))[0].recipe, {})
  })

  test('an explicit projection answers null for an absent property', async () => {
    assertEquals(
      await sparse.rows(
        '.recipe .entity.eid=sparse .fields=recipe.title,recipe.baked',
      ),
      [{ eid: 'sparse', 'recipe.title': '', 'recipe.baked': null }],
    )
  })
})
