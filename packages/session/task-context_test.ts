// Task context is frozen once, with exact revisions and releases appended
// later. Pure values make prefix stability observable without a provider.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { admitted, changes, items, snapshot } from './task-context.ts'

test('task snapshots keep exact specs and distinguish edits from releases', () => {
  let before = snapshot([{
    entity: { eid: 't1' },
    doc: { title: 'Draft', body: 'Keep it.' },
  }])
  let original = JSON.stringify(items(before))
  let after = snapshot([{
    entity: { eid: 't1' },
    doc: { title: 'Draft', body: 'Sync it.' },
  }, { entity: { eid: 't2' }, doc: { title: 'Next' } }])
  assertEquals(
    changes(before, after),
    'Claimed task t1\nDraft\n\nSync it.\n\nClaimed task t2\nNext',
  )
  assertEquals(changes(after, after), '')
  assertEquals(
    changes(after, {}),
    'Released task t1: no longer claimed by this session.\n\n' +
      'Released task t2: no longer claimed by this session.',
  )
  assertEquals(JSON.stringify(items(before)), original)
})

test('the newest task notice belongs to its checkpoint, not another session', () => {
  let mark = {
    entity: { eid: 'cp' },
    entry: { seq: 4, session: 'me' },
    checkpoint: { tasks: { t1: { body: 'old' } } },
  }
  let entries = [mark, {
    entity: { eid: 'change' },
    entry: { seq: 5, session: 'me' },
    task_context: { checkpoint: 'cp', tasks: { t1: { body: 'new' } } },
  }, {
    entity: { eid: 'fork-change' },
    entry: { seq: 6, session: 'fork' },
    task_context: { checkpoint: 'cp', tasks: { t1: { body: 'fork' } } },
  }, {
    entity: { eid: 'elsewhere' },
    entry: { seq: 7, session: 'me' },
    task_context: { checkpoint: 'other', tasks: {} },
  }]
  assertEquals(admitted([mark], mark, 'me'), { t1: { body: 'old' } })
  assertEquals(admitted(entries, mark, 'me'), { t1: { body: 'new' } })
})

test('a session hears of a release only for a task it held', () => {
  let mark = {
    entity: { eid: 'cp' },
    entry: { seq: 4, session: 'me' },
    checkpoint: { tasks: { t1: { title: 'Mine' } } },
  }
  assertEquals(
    changes(admitted([mark], mark, 'me'), {}),
    'Released task t1: no longer claimed by this session.',
  )
})

test('a fork that never claimed a task is not told it was released', () => {
  let locus = {
    entity: { eid: 'cp' },
    entry: { seq: 40, session: 'locus' },
    checkpoint: { tasks: { t1: { title: 'Held by the locus.' } } },
  }
  let entries = [locus, {
    entity: { eid: 'held' },
    entry: { seq: 41, session: 'locus' },
    task_context: {
      checkpoint: 'cp',
      tasks: { t1: { title: 'Held by the locus.' } },
    },
  }]
  assertEquals(changes(admitted(entries, locus, 'fork'), {}), '')
})

test('a fork is told of its own claim and of its release, at any seq', () => {
  let locus = {
    entity: { eid: 'cp' },
    entry: { seq: 40, session: 'locus' },
    checkpoint: { tasks: {} },
  }
  let claimed = { t2: { title: 'Mine' } }
  let entries = [locus, {
    entity: { eid: 'claim' },
    entry: { seq: 2, session: 'fork' },
    task_context: { checkpoint: 'cp', tasks: claimed },
  }]
  assertEquals(admitted(entries, locus, 'fork'), claimed)
  assertEquals(
    changes(admitted(entries, locus, 'fork'), {}),
    'Released task t2: no longer claimed by this session.',
  )
})
