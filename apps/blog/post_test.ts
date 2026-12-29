import { equal, ok, test } from '@yaks/testing'
import { owed, type Post, rowOf, valuesOf } from './post.ts'

let full = {
  title: 'First post',
  kind: 'How-to',
  summary: 'A greeting.',
  body: 'Hello.',
}
let stored: Post = {
  entity: { eid: 'a' },
  ...rowOf('a', full) as object,
} as Post

test('a draft needs a title, and a published post all its page shows', () => {
  ok(owed({}, [], undefined, false))
  equal(owed({ title: 'Idea' }, [], undefined, false), undefined)
  for (let name of Object.keys(full)) {
    ok(owed({ ...full, [name]: ' ' }, [], undefined, true), name)
  }
  equal(owed(full, [], undefined, true), undefined)
})

test('two posts cannot share an address, and a post keeps its own', () => {
  ok(owed(full, [stored], undefined, false))
  equal(owed(full, [stored], 'a', true), undefined)
})

test('editing a stored post writes back what it held, and clearing clears', () => {
  equal(rowOf('a', valuesOf(stored)).post, stored.post as never)
  equal(rowOf('a', { ...valuesOf(stored), summary: '' }).post.summary, null)
})
