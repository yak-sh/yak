// A value holding a long string is written the slower way, to the same text.
import { equal, test } from '@yaks/testing'
import { json } from './mod.ts'

test('a long string is written as JSON.stringify writes it, wherever it is held', () => {
  let long = 'a "line"\n'.repeat(2_000_000)
  let text = JSON.stringify(long)
  equal(json(long) == text, true)
  equal(json([1, { body: long }]) == `[1,{"body":${text}}]`, true)
})
