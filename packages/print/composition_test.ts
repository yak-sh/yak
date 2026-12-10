import { equal, test } from '@yaks/testing'
import { lettering, wrap } from './composition.ts'
import { geometry, products } from './layout.ts'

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

// The cover package the owner locked on 2026-07-08 (M-12527): a picture
// book's spine carries its title alone, with no byline, and PrintBound's
// name sits at the bottom-right of the back; nothing else is lettered.
test('a lettered cover carries its title on the spine and the colophon at the back’s bottom-right, 2026-07-08', () => {
  let spec = products.hardcover, box = geometry(spec, 140)
  let title = 'Maya & the Moon Garden'
  let [spine, colophon, ...rest] = lettering(
    spec,
    box,
    title,
    mono,
    'PrintBound',
  )
  equal(rest, [])
  equal([spine.text, spine.rotate, spine.size], [title, -90, 16])
  let mid = box.edge + spec.width + box.spine / 2
  equal((spine.x + spine.size * .35).toFixed(6), mid.toFixed(6))
  equal(spine.y - title.length * spine.size / 2, box.height / 2)
  equal(colophon.text, 'PrintBound')
  equal(colophon.x + 10 * 11, box.back + spec.width - box.safe)
  equal(colophon.y, box.edge + box.safe)
})

test('a lettered cover carries only the type that fits and was asked for', () => {
  let soft = products.picture, hard = products.hardcover
  equal(lettering(soft, geometry(soft, 32), 'Pip', mono), [])
  equal(
    lettering(hard, geometry(hard, 32), 'Pip', mono).map((r) => r.text),
    ['Pip'],
  )
  let long = 'A'.repeat(200)
  equal(lettering(hard, geometry(hard, 32), long, mono), [])
})
