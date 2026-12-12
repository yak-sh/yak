// A transaction's projection cuts the answer after matching and visibility.
import { assertEquals } from '@std/assert'
import { after } from '@yaks/fp'
import { parse } from '@yaks/query'
import { val } from '@yaks/sql'
import { loadVocab } from '@yaks/vocab'
import { graphTests } from './testing.ts'

let vocab = loadVocab([{
  $defs: {
    doc: { component: true, properties: { title: { type: 'string' } } },
    summary: {
      component: true,
      properties: {
        label: { type: 'string' },
        value: { type: 'number', computed: true },
      },
    },
  },
}])

await graphTests(async ({ adapter, store, test }) => {
  let s = await store(vocab, {
    number: false,
    computed: { 'summary.value': () => 7 },
    derived: { 'summary.value': { tag: 'number', expr: () => val(7) } },
  })
  await s.tx((tx) =>
    tx.patch([{
      entity: { eid: 'one' },
      doc: { title: 'One' },
      summary: {},
    }])
  )

  test('transaction read projections retain full matching', async () => {
    let [row] = await s.tx((tx) =>
      tx.read('.doc.title=One', undefined, ['summary'])
    )
    assertEquals(row.summary, { value: 7 })
    assertEquals(row.doc, undefined)
    let [bySummary] = await s.tx((tx) =>
      tx.read('.summary.value=7', undefined, ['doc'])
    )
    assertEquals(bySummary.doc, { title: 'One' })
    assertEquals(bySummary.summary, undefined)
  })

  test('transaction reads can select identity alone', async () => {
    assertEquals(await s.tx((tx) => tx.read('.doc', undefined, [])), [
      { entity: { eid: 'one' } },
    ])
  })

  test('transaction read projections preserve whole bundles by default', async () => {
    let [row] = await s.tx((tx) => tx.read('.doc'))
    assertEquals(row.doc, { title: 'One' })
    assertEquals(row.summary, { value: 7 })
  })

  test('transaction read projections see pending writes without exposing other components', async () => {
    let find = parse('.doc.title=Fresh')
    let [row] = await s.tx((tx) =>
      after(
        tx.patch([{
          entity: { eid: 'fresh' },
          doc: { title: 'Fresh' },
          summary: { label: 'New' },
        }]),
        () => tx.read(find, undefined, ['summary']),
      )
    )
    // D1 evaluates pending rows in memory. Its SQL-derived value is available
    // once the write is committed and the database can evaluate the expression.
    assertEquals(
      row.summary,
      adapter == 'd1' ? { label: 'New' } : { label: 'New', value: 7 },
    )
    assertEquals(row.doc, undefined)
    let [committed] = await s.tx((tx) => tx.read(find, undefined, ['summary']))
    assertEquals(committed.summary, { label: 'New', value: 7 })
  })

  test('transaction read projections preserve visibility', async () => {
    let visibility = { entity: '.entity.eid=missing' }
    assertEquals(
      await s.tx((tx) => tx.read('.doc', { visibility }, [])),
      [],
    )
  })
})
