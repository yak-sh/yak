import { equal, test } from '@yaks/testing'
import { type Box, land } from './keys.ts'

let at = (left: number, top: number, width = 10, height = 10): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})

test('a move lands on the nearest item that way, the beam first', () => {
  let cases: [
    string,
    (Box | undefined)[],
    number,
    Parameters<typeof land>[2],
    number | undefined,
  ][] = [
    // A wide title over a row of two: down lands on the row's first.
    ['title down', [at(0, 0, 100), at(0, 20), at(50, 20)], 0, 'down', 1],
    // The next row's item, though off to the side, beats one far below.
    ['next row first', [at(80, 0), at(0, 20), at(0, 300, 200)], 0, 'down', 1],
    // Aligned and near beats near and aside.
    ['beam', [at(0, 0), at(30, 15), at(0, 20)], 0, 'down', 2],
    // An item inside another, or beside it, is neither below nor above.
    ['inside', [at(0, 0, 100, 40), at(10, 10)], 0, 'down', undefined],
    ['beside', [at(0, 0), at(20, 0)], 0, 'up', undefined],
    // Left and right keep to the row.
    ['right', [at(0, 0), at(20, 30), at(40, 0)], 0, 'right', 2],
    ['left edge', [at(0, 0), at(20, 0)], 0, 'left', undefined],
    // Out of sight below or above is reached in reading order; never sideways.
    ['out of sight down', [at(0, 0), undefined], 0, 'down', 1],
    ['out of sight up', [undefined, at(0, 0)], 1, 'up', 0],
    ['out of sight right', [at(0, 0), undefined], 0, 'right', undefined],
    ['from out of sight', [at(0, 0), undefined, undefined], 1, 'down', 2],
    // From nowhere: the first in sight, or the last walking up.
    ['start down', [undefined, at(0, 0), at(0, 20)], -1, 'down', 1],
    ['start up', [undefined, at(0, 0), at(0, 20)], -1, 'up', 2],
    ['first', [undefined, at(0, 0)], 1, 'first', 0],
    ['last', [at(0, 0), undefined], 0, 'last', 1],
  ]
  for (let [name, boxes, from, move, want] of cases) {
    equal(land(boxes, from, move), want, name)
  }
  let view = at(0, 100, 100, 100)
  equal(land([at(0, 0), at(0, 120), at(0, 150)], -1, 'down', view), 1)
  equal(land([at(0, 0), at(0, 120), at(0, 300)], -1, 'up', view), 1)
})
