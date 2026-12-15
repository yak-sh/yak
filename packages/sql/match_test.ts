// A rule's read overrides read a batch through its overlay, as the rule's own
// tables do: a property derived from a component the batch covers reads the
// batch's row, whether or not a write has raised the component's table.
import { cleanup, equal, test } from '@yaks/testing'
import { match, reads } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { open } from '../sqlite/db.ts'
import { storage } from '../sqlite/mod.ts'
import { bindings } from '../sqlite/rules.ts'
import { col, eq, fn, select, sub, table } from './mod.ts'

let vocab = loadVocab({
  $defs: {
    note: { component: true, properties: { title: { type: 'string' } } },
    tag: { component: true, properties: { name: { type: 'string' } } },
  },
})
// A title read from its own table, as a content-addressed body is
// (@yaks/blob `blobRead`): the expression names `note` itself.
let derived = {
  'note.title': {
    tag: 'text' as const,
    expr: (owner: Parameters<typeof eq>[1]) =>
      fn(
        'upper',
        sub(select({
          cols: [col('title', '__c')],
          from: table('note', '__c'),
          where: eq(col('entity', '__c'), owner),
        })),
      ),
  },
}
let rule = match('.note, note.title=$t')

// The title a batch writing one note binds, over a file that has written
// `written` and holds no table for `absent`.
let bound = (written: object[], absent: string[]) => {
  let driver = open(':memory:')
  cleanup(driver.close)
  let s = storage(driver, vocab, { derived })
  s.install()
  if (written.length) s.tx((tx) => tx.patch(written as never))
  let batch = [{ entity: { eid: 'n1' }, note: { title: 'hi' } }]
  return bindings(driver, vocab, [rule], batch, reads(rule, vocab), {
    absent,
    derived,
  })[0].map((b) => b.vars.t)
}

test("a rule's derived read sees the batch's row through the overlay", () => {
  let note = { entity: { eid: 'n0' }, note: { title: 'old' } }
  let tag = { entity: { eid: 't0' }, tag: { name: 'x' } }
  equal(bound([], ['note', 'tag']), ['HI'])
  equal(bound([tag], ['note']), ['HI'])
  equal(bound([note], []), ['HI'])
})
