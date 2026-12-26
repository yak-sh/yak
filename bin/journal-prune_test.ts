import { col, eq, insert, select, table, val } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { equal, test } from '@yaks/testing'
import { prune } from './journal-prune.ts'

let d = open(':memory:')
let create = (name: string, key: string, ...cols: string[]) =>
  d.query({
    t: 'create table',
    name,
    cols: [
      { name: key, type: key == 'id' ? 'integer' : 'text', pk: true },
      ...cols.map((name) => ({ name })),
    ],
  })
create('journal_word', 'recorded', 'label', 'row')
create('journal_change', 'id', 'entity', 'component', 'tx')
d.query({
  t: 'create index',
  name: 'journal_change_comp',
  on: 'journal_change',
  cols: [col('component')],
})
create('journal_field', 'id', 'change', 'value')
create('server_meta', 'k', 'v')
d.query(
  insert(
    'journal_word',
    ...['entry', 'call', 'result', 'output', 'execution', 'attempt']
      .map((label) => ({ recorded: label, label, row: label })),
  ),
)
let rows = Array.from({ length: 52 }, (_, i) => i + 1)
d.query(
  insert(
    'journal_change',
    ...rows.map((id) => ({
      id,
      entity: id,
      tx: 1,
      component: id == 52 ? 'doc' : 'call',
    })),
  ),
)
d.query(
  insert(
    'journal_field',
    ...rows.map((id) => ({ id, change: id, value: 'before' })),
  ),
)
let ids = () =>
  d.query(
    select({
      cols: [col('id')],
      from: table('journal_change'),
      order: [col('id')],
    }),
  ).map((r) => r.id)
let fields = () =>
  d.query(
    select({
      cols: [col('change')],
      from: table('journal_field'),
      order: [col('id')],
    }),
  ).map((r) => r.change)
let marker = () =>
  d.query(
    select({
      cols: [col('v')],
      from: table('server_meta'),
      where: eq(col('k'), val('journal:prune')),
    }),
  ).map((r) => r.v)

test('a write lock over two seconds stops after commit and resumes from that window', async () => {
  let ticks = 0
  equal(await prune('prune', d, () => ticks++ * 2001), 1)
  equal(marker(), ['50'])
  equal(ids(), [51, 52])
  equal(fields(), [51, 52])
  equal(await prune('prune', d), 0)
  equal(marker(), [])
  equal(ids(), [52])
  equal(fields(), [52])
  equal(await prune('prune', d), 0)
  equal(ids(), [52])
  equal(fields(), [52])
})
