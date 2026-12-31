// A file's schema list is read whole once, then only for what was made since,
// and always answers what a connection reading it afresh does.
import { cleanup, equal, test } from '@yaks/testing'
import { open } from '@yaks/sqlite/db'
import type { Stmt } from './ast.ts'
import { catalogue } from './catalogue.ts'
import { revision } from './revision.ts'

let dir = Deno.makeTempDirSync()
cleanup(() => Deno.removeSync(dir, { recursive: true }))
let path = `${dir}/schema.db`
let d = open(path)
let wholes = 0, query = d.query
d.query = (s) => {
  if (
    s.t == 'select' && !s.where &&
    JSON.stringify(s.from ?? null).includes('sqlite_schema')
  ) wholes++
  return query(s)
}

let made = (name: string): Stmt => ({
  t: 'create table',
  name,
  cols: [{ name: 'a' }],
})
let index = (on: string): Stmt => ({
  t: 'create index',
  name: `${on}_a`,
  on,
  cols: [{ t: 'col', name: 'a' }],
})
let gone = (kind: 'table' | 'index', name: string): Stmt => ({
  t: 'drop',
  kind,
  name,
})
let names = () => catalogue(d).map((o) => o.name)

test('what a transaction makes is read without the whole list again', () => {
  names()
  d.query({ t: 'begin' })
  names()
  let before = wholes
  d.query(made('one'))
  equal(names(), ['one'])
  d.query(index('one'))
  d.query(made('two'))
  equal(names(), ['one', 'one_a', 'two'])
  d.query({ t: 'commit' })
  equal(names(), ['one', 'one_a', 'two'])
  equal(wholes, before)
})

test('a drop, a rename and a rollback inside a transaction are seen', () => {
  d.query({ t: 'begin' })
  names()
  d.query(gone('index', 'one_a'))
  equal(names(), ['one', 'two'])
  d.query(gone('table', 'two'))
  d.query(made('three'))
  equal(names(), ['one', 'three'])
  d.query({ t: 'alter table', table: 'three', rename: 'four' } as Stmt)
  equal(names(), ['four', 'one'])
  d.query({ t: 'savepoint', name: 's' })
  d.query(made('five'))
  equal(names(), ['five', 'four', 'one'])
  d.query({ t: 'rollback', to: 's' })
  d.query(made('six'))
  equal(names(), ['four', 'one', 'six'])
  d.query({ t: 'rollback' })
  equal(names(), ['one', 'one_a', 'two'])
})

test('another connection’s drop and create are seen', () => {
  names()
  let other = open(path)
  other.query(gone('table', 'two'))
  other.query(made('seven'))
  equal(names(), ['one', 'one_a', 'seven'])
  equal(names(), catalogue(other).map((o) => o.name))
  other.close()
})

test('a connection’s own commit is not taken for another’s, and another’s still is', () => {
  names()
  let outside = revision(d, 'outside')
  d.query({ t: 'begin' })
  names()
  d.query(made('eight'))
  d.query({ t: 'commit' })
  equal(names().includes('eight'), true)
  equal(revision(d, 'outside'), outside)
  let other = open(path)
  other.query(made('nine'))
  other.close()
  equal(names().includes('nine'), true)
  equal(revision(d, 'outside') > outside, true)
})
