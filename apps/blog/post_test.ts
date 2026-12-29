import { equal, ok, test } from '@yaks/testing'
import { owed, type Post, rowOf, valuesOf } from './post.ts'

let full = {
  title: 'First post',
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

test('drafts whose titles suggest no address do not collide', () => {
  let first = rowOf('j', { title: '春の庭' }) as object as Post
  equal(owed({ title: '夏の庭' }, [first], undefined, false), undefined)
  ok(owed({ ...full, title: '夏の庭' }, [first], undefined, true))
})

test('a button needs its words and a web address', () => {
  let with_ = (v: object) => owed({ ...full, ...v }, [], undefined, true)
  ok(with_({ action: 'Read' }))
  ok(with_({ href: 'example.com' }))
  ok(with_({ action: 'Read', href: 'mailto:a@example.com' }))
  ok(with_({ action: 'Read', href: '/guide' }))
  equal(with_({ action: 'Read', href: 'example.com/guide' }), undefined)
})
