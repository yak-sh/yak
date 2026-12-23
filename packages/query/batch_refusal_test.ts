// A refused variable says its name, the bundle it is written in and what is allowed.

import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { batch } from './mod.ts'
import type { QuerySyntax } from './parse.ts'

let refusal = (q: string): QuerySyntax => {
  try {
    batch(q)
  } catch (e) {
    return e as QuerySyntax
  }
  throw new Error(`${q} was not refused`)
}

test('a variable that joins on = names itself, its bundle and the fix', () => {
  let e = refusal('$a .b; .c.d>$a')
  assertEquals(e.summary, 'A variable joins on =.')
  assertStringIncludes(e.message, "$a in bundle 2 of 2, '.c.d>$a'")
  assertStringIncludes(e.message, 'write .c.d=$a')
})

test('a variable inside an alternative names its bundle and the fix', () => {
  let e = refusal('$a .b; (.c.d=$a|.e)')
  assertEquals(
    e.summary,
    'A variable stands inside an alternative or a nested test.',
  )
  assertStringIncludes(e.message, "$a in bundle 2 of 2, '(.c.d=$a|.e)'")
  assertStringIncludes(e.message, 'a clause of its own')
})

test('a variable that alone selects every entity says which bundle', () => {
  let e = refusal('$a; .c.d=1')
  assertEquals(e.summary, 'A variable alone selects every entity.')
  assertStringIncludes(e.message, "$a in bundle 1 of 2, '$a'")
})
