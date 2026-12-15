import { equal, test } from '@yaks/testing'
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'
import { loadVocab } from '@yaks/vocab'
import type { BindOpts } from '@yaks/sql'
import { fields } from './fields.ts'
import { snapshotSearch } from './snapshot.ts'

let vocab = loadVocab({
  $defs: {
    note: {
      component: true,
      properties: {
        label: { type: 'string' },
        title: { type: 'string', search: true },
      },
    },
    text: { component: true, properties: { body: { type: 'string' } } },
    entry: { component: true, search: ['text.body'] },
    quarantined: { component: true, found: false },
    empty: {
      component: true,
      properties: { title: { type: 'string', search: true } },
    },
  },
})

test('snapshot word predicates use only declared, visible text', () => {
  let db = open(':memory:')
  using _close = { [Symbol.dispose]: () => db.close() }
  let store: ReturnType<typeof storage> = storage(db, vocab, {
    extend: [snapshotSearch(fields(vocab), () => store.statements)],
  })
  store.install()
  store.tx((tx) =>
    tx.patch([
      { entity: { eid: 'visible' }, note: { title: 'Café, council minutes' } },
      { entity: { eid: 'suffix' }, note: { title: 'council subminutes' } },
      { entity: { eid: 'label' }, note: { label: 'council minutes' } },
      { entity: { eid: 'prefix' }, note: { title: 'Café minuted' } },
      {
        entity: { eid: 'scoped' },
        note: { label: 'public' },
        entry: {},
        text: { body: 'council minutes' },
      },
      { entity: { eid: 'no-entry' }, text: { body: 'council minutes' } },
      {
        entity: { eid: 'quarantined' },
        note: { title: 'council minutes' },
        quarantined: {},
      },
    ])
  )
  let read = (q: string, visibility?: BindOpts['visibility']) =>
    store.read(q, { visibility }).map((b) => b.entity.eid).sort()
  equal(read('cafe minut* .note'), ['prefix', 'visible'])
  equal(read('"Council Minutes"'), ['scoped', 'visible'])
  equal(read('minutes* .entity.eid=visible'), ['visible'])
  equal(read('(minutes*|.note.title="council subminutes")'), [
    'scoped',
    'suffix',
    'visible',
  ])
  equal(read('"!!!"'), [])
  for (let comp of ['text', 'entry']) {
    let visibility = { components: { [comp]: '.entity.eid!=scoped' } }
    equal(read('minutes*', visibility), ['visible'])
    equal(store.rows('minutes* .count', { visibility })[0]?.n, 1)
  }
  equal(read('minutes*', { entity: '.entity.eid=visible' }), ['visible'])
})
