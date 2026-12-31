import { test } from '@yaks/testing'
import * as bits from '@yaks/voxel/bits'

test('Willow buildings can use the shared voxel pieces', () => {
  for (const piece of ['shingles', 'awning', 'portal', 'casement'] as const) {
    if (typeof bits[piece] !== 'function') {
      throw new Error(`Missing voxel piece: ${piece}`)
    }
  }
})
