// What separates bundles, and what each bundle is told of the others.

import { test } from '@yaks/testing'
import { assertEquals, assertThrows } from '@std/assert'
import { batch, bundles, type Clause, type Join, parse } from './mod.ts'

let join = (cs: Clause[]) => cs.find((c): c is Join => c.kind == 'join')

test('a line that is no batch reads as it always did', () => {
  for (
    let q of [
      '.a.b=x;y',
      'foo;bar',
      "don't stop; now",
      'moss; .task',
      '.a.b="x; y"',
      '(.a.b=x;y|.c)',
      '.a.b=x;',
      '.comment.target=$foo',
    ]
  ) assertEquals(batch(q), [parse(q)], q)
})

test('a dotless clause opens a bundle, and an empty one is dropped', () => {
  assertEquals(bundles('task.status=open;; .doc ;'), [
    'task.status=open',
    '.doc',
  ])
})

test('a name written once constrains nothing', () => {
  assertEquals(batch('$a .task; .comment.target=$b'), [
    parse('.task'),
    parse('.comment.target'),
  ])
})

test('a bundle carries every bundle its names reach, and no other', () => {
  let [a, b, c, d] = batch(
    '$a .app; .deploy.app=$a .deploy.by=$p .limit=2; $p ?doc; .note',
  )
  assertEquals(join(a.clauses)!.with.length, 2)
  assertEquals(join(b.clauses)!.slots.map((s) => s.name), ['a', 'p'])
  // what shapes a bundle's answer is no part of the join
  assertEquals(
    join(a.clauses)!.with[0].query,
    parse('.deploy.app .deploy.by'),
  )
  assertEquals(join(a.clauses)!.with[1].query, parse('.entity.eid'))
  assertEquals(join(c.clauses)!.with.length, 2)
  assertEquals(d, parse('.note'))
})

test('a name written twice in one bundle equates its two properties', () => {
  let [q] = batch('$x .edge.from=$x')
  assertEquals(join(q.clauses), {
    kind: 'join',
    slots: [
      { name: 'x', path: ['entity', 'eid'] },
      { name: 'x', path: ['edge', 'from'] },
    ],
    with: [],
  })
})

test('a variable joins on = as a clause of its own', () => {
  assertThrows(() => batch('$a .b; .c.d>$a'), SyntaxError, 'joins on =')
  assertThrows(() => batch('$a .b; (.c.d=$a|.e)'), SyntaxError, 'alternative')
  assertThrows(() => parse('.task; .doc'), SyntaxError, 'separates the bundles')
})
