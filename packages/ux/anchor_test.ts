import { equal, test } from '@yaks/testing'
import {
  anchorAt,
  type Box,
  follows,
  type Laid,
  rekey,
  topOf,
  walk,
} from './anchor.ts'

// Items of the given heights, stacked from `top`; one of no height is not
// laid out. Each box read is counted in `read`.
let laid = (
  top: number,
  ...items: [string, number][]
): Laid & { read: number[] } => {
  let boxes: (Box | undefined)[] = items.map(([, height]) => {
    let box = height ? { top, height } : undefined
    top += height
    return box
  })
  let read: number[] = []
  let box = (at: number) => (read.push(at), boxes[at])
  return { ids: items.map(([id]) => id), box, read }
}

// Where the view begins once the list is laid out again, for a reader who
// stood `top` into the list as it was.
let after = (was: Laid, top: number, now: Laid) => {
  let anchor = rekey(anchorAt(was, top), was.ids, now.ids)!
  return { anchor, top: topOf(anchor, now) }
}

let items: [string, number][] = [['a', 100], ['b', 50], ['c', 80]]
let list = laid(0, ...items)

test('a reader stays on the item they were reading as the list changes', () => {
  equal(after(list, 120, laid(0, ['z', 300], ...items)), {
    anchor: { id: 'b', offset: 20 },
    top: 420,
  })
  equal(after(list, 120, laid(0, ['a', 260], ['b', 50], ['c', 80])), {
    anchor: { id: 'b', offset: 20 },
    top: 280,
  })
  equal(
    after(list, 120, laid(0, ['a', 100], ['b', 50], ['c', 900], ['d', 40])),
    {
      anchor: { id: 'b', offset: 20 },
      top: 120,
    },
  )
  equal(after(list, 120, laid(0, ['b', 10], ['c', 80])), {
    anchor: { id: 'b', offset: 20 },
    top: 20,
  })
  equal(after(list, 400, laid(0, ['a', 100], ['b', 50], ['c', 80], ['d', 9])), {
    anchor: { id: 'c', offset: 250 },
    top: 400,
  })
})

test('a removed item hands the reader to the next that stayed', () => {
  equal(after(list, 120, laid(0, ['y', 40], ['a', 100], ['c', 80])), {
    anchor: { id: 'c', offset: 0 },
    top: 140,
  })
  equal(after(list, 200, laid(0, ['a', 100], ['b', 50])), {
    anchor: { id: 'b', offset: 0 },
    top: 100,
  })
  equal(rekey({ id: 'a', offset: 3 }, ['a'], []), undefined)
})

test('a view above the first item keeps the gap', () => {
  equal(anchorAt(laid(40, ['a', 10]), 0), { id: 'a', offset: -40 })
  equal(topOf({ id: 'a', offset: -40 }, laid(400, ['a', 10])), 360)
  equal(anchorAt(laid(0), 0), undefined)
})

test('a long list is anchored reading a few of its items', () => {
  let many = laid(
    0,
    ...Array.from({ length: 1000 }, (_, i): [string, number] => [`r${i}`, 50]),
  )
  equal(anchorAt(many, 30_020), { id: 'r600', offset: 20 })
  equal(many.read.length <= 11, true)
  equal(anchorAt(many, 90_000), { id: 'r999', offset: 40_050 })
})

test('an item not laid out is passed over', () => {
  let folded = laid(0, ['a', 100], ['b', 0], ['c', 0], ['d', 50], ['e', 0])
  equal(anchorAt(folded, 120), { id: 'd', offset: 20 })
  equal(anchorAt(folded, 20), { id: 'a', offset: 20 })
  equal(anchorAt(folded, 500), { id: 'd', offset: 400 })
  equal(topOf({ id: 'b', offset: 0 }, folded), undefined)
  equal(anchorAt(laid(0, ['a', 0], ['b', 0]), 0), undefined)
})

test('a walk crosses items and stops at either end', () => {
  let sizes = [3, 1, 4]
  let size = (i: number) => sizes[i]
  equal(walk({ index: 0, offset: 2 }, 2, size, 3), { index: 2, offset: 0 })
  equal(walk({ index: 2, offset: 1 }, -3, size, 3), { index: 0, offset: 2 })
  equal(walk({ index: 1, offset: 0 }, -9, size, 3), { index: 0, offset: 0 })
  equal(walk({ index: 1, offset: 0 }, 9, size, 3), { index: 2, offset: 3 })
  equal(walk({ index: 2, offset: 9 }, 0, size, 3), { index: 2, offset: 3 })
})

test('a reader follows the end once at it, until they move up', () => {
  equal(follows(false, { was: 0, now: 100, end: true }), true)
  equal(follows(true, { was: 100, now: 90, end: false }), false)
  equal(follows(true, { was: 100, now: 100, end: false }), true)
  equal(follows(false, { was: 50, now: 60, end: false }), false)
})
