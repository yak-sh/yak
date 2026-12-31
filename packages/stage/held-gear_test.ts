import { deepStrictEqual, equal, ok } from 'node:assert/strict'
import type { Box } from '@yaks/voxel/boxes'
import { heldBoxes, strikeFamily, trimmedArmor } from './held-gear.ts'

Deno.test('Willow accents keep the authored recipe in exactly the plain grip', () => {
  let own: Box[] = [[[-.1, .42, -.03], [.2, .58, .06], 0x786066]]
  let before = structuredClone(own)
  for (
    const family of [
      'sword',
      'dagger',
      'bow',
      'staff',
      'axe',
      'hammer',
      'shield',
    ]
  ) {
    let hold = family === 'bow'
      ? { at: .45, across: true as const }
      : { at: .12, hung: true as const }
    let plain = heldBoxes(own, hold)
    let willow = heldBoxes(own, hold, family, true)
    deepStrictEqual(willow.slice(0, plain.length), plain)
    ok(willow.length > plain.length && willow.length <= plain.length + 4)
    deepStrictEqual(own, before)
  }
  equal(trimmedArmor(own, 'body', false), own)
  deepStrictEqual(trimmedArmor(own, 'body', true).slice(0, 1), own)
})

Deno.test('a refit holds the current visual strike through impact and recovery', () => {
  let begin = strikeFamily(undefined, 'sword', .15, -1)
  equal(strikeFamily(begin, 'bow', .33, .15), 'sword')
  equal(strikeFamily(begin, 'bow', .8, .33), 'sword')
  equal(strikeFamily(begin, 'bow', .02, .8), 'bow')
  equal(strikeFamily(begin, 'bow', -1, .8), undefined)
})
