import { equal, test } from '@yaks/testing'
import { wrap } from './composition.ts'

// A monospace font: every character is one unit wide at size 1.
let mono = { widthOfTextAtSize: (s: string, size: number) => s.length * size }
let lines = (value: string, width: number) => wrap(value, mono, 1, width)

test('wrap fills each line to its width with single spaces between words', () => {
  equal(lines('one two three four', 9), ['one two', 'three', 'four'])
  equal(lines('one two three four', 13), ['one two three', 'four'])
  equal(lines('  spaced   out  ', 20), ['spaced out'])
  equal(lines('', 10), [])
})

test('wrap breaks a word wider than the line between its characters', () => {
  equal(lines('a abcdefgh b', 3), ['a', 'abc', 'def', 'gh', 'b'])
})

test('wrap measures each distinct word once, however long the text', () => {
  let calls = 0
  let counted = {
    widthOfTextAtSize: (s: string, size: number) => (calls++, s.length * size),
  }
  wrap(Array(2000).fill('the fox ran').join(' '), counted, 1, 40)
  equal(calls, 4)
})
