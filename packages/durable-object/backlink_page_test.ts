// A page of what points at an entity, in a store whose vocabulary holds many
// reference columns: workerd reads no statement past 100,000 bytes, and one
// writing the union of every reference column for each road it might take was
// 195,969 (bug ca9835f3). The stand-in holds workerd's limits, so a statement
// it would refuse throws here.
import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { parse } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { durable } from './testing.ts'
import { storage } from './store.ts'

let WIDE = 120
let vocab = loadVocab([{
  $defs: {
    doc: { component: true, properties: { title: { type: 'string' } } },
    due: {
      component: true,
      properties: { at: { type: 'string', format: 'date-time', index: true } },
    },
    secret: { component: true, properties: {} },
    ...Object.fromEntries(Array.from({ length: WIDE }, (_, i) => [
      `pointer${i}`,
      {
        component: true,
        properties: { to: { type: 'string', ref: 'entity' } },
      },
    ])),
  },
}])
let store = storage(durable(), vocab)
store.install()
let g = graph({
  vocab,
  storage: store,
  plugins: [{ name: 'sight', scope: () => ({ entity: '!secret' }) }],
})
let day = (n: number) => `2026-01-0${n}T00:00:00.000Z`
// Every reference column holds a row, so none is left out of the union as a
// table the file lacks. The last ones point at the target.
await g.apply([
  { entity: { eid: 'target' }, doc: { title: 'Target' } },
  { entity: { eid: 'other' }, doc: { title: 'Other' } },
  ...Array.from({ length: WIDE }, (_, i) => {
    let near = WIDE - i
    return {
      entity: { eid: `r${near}` },
      [`pointer${i}`]: { to: near <= 5 ? 'target' : 'other' },
      doc: { title: `R${near}` },
      ...near <= 4 ? { due: { at: day(near) } } : {},
      ...near == 4 ? { secret: {} } : {},
    }
  }),
])
let page = async (q: string) => (await g.rows(parse(q))).map((r) => r.eid)

test('a page of backlinks in a property’s order fits the statement workerd reads', async () => {
  equal({
    newest: await page(
      '.refs=target .order=-due.at .limit=2 .fields=doc.title,due.at',
    ),
    oldest: await page('.refs=target .order=due.at .limit=3'),
    last: await page('.refs=target .order[last]=due.at .limit=9'),
    beside: await page('.doc .refs=target .order=-due.at .limit=2'),
    bounded: await page(
      `.refs=target .due.at<${day(3)} .order=-due.at .limit=2`,
    ),
  }, {
    newest: ['r3', 'r2'],
    oldest: ['r5', 'r1', 'r2'],
    last: ['r1', 'r2', 'r3', 'r5'],
    beside: ['r3', 'r2'],
    bounded: ['r2', 'r1'],
  })
})

test('a page of backlinks in the default order fits the statement workerd reads', async () => {
  equal((await page('.refs=target .limit=9')).sort(), ['r1', 'r2', 'r3', 'r5'])
})
