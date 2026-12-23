import { test } from '@yaks/testing'
import { assertEquals, assertThrows } from '@std/assert'
import { nounsIn } from './nouns.ts'
import { pick } from './pick.ts'

test('a noun is described by the document that declares it', () => {
  assertEquals(
    nounsIn([{ title: 'x' }, { nouns: { task: 'Tasks: create one.' } }]),
    { task: 'Tasks: create one.' },
  )
})

test('two documents describing one noun differently are refused', () => {
  assertThrows(
    () => nounsIn([{ nouns: { task: 'a' } }, { nouns: { task: 'b' } }]),
    Error,
    'described twice',
  )
})

test('a noun described two ways is reported and left out, and the other lines still show', () => {
  let reported: string[] = []
  assertEquals(
    nounsIn(
      [{ nouns: { task: 'a', run: 'b' } }, { nouns: { task: 'c' } }],
      (error) => reported.push(error.message),
    ),
    { run: 'b' },
  )
  assertEquals(reported, ["noun 'task' is described twice"])
})

test('a picked document keeps the nouns it describes', () => {
  let doc = {
    title: 'work',
    $defs: {
      task: { component: true, type: 'object', properties: {} },
      claim: { component: true, type: 'object', properties: {} },
    },
    nouns: { task: 'Tasks: create one.' },
  }
  assertEquals(nounsIn([pick(doc, ['task'])]), { task: 'Tasks: create one.' })
})
