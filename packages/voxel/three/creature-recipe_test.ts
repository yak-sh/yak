import { gelRecipe, isGel } from './creature-recipe.ts'
import type { Rig } from './puppet.ts'
import { strict as assert } from 'node:assert'
Deno.test('an existing gel gains a face and buds without editing the saved rig', () => {
  const f: Rig = {
    parts: [{
      name: 'mass',
      pivot: [0, 0, 0],
      boxes: [[[-0.5, 0, -0.5], [1, 0.75, 1], 0xaaffbb]],
    }],
    height: 1,
    gait: 'hop',
    bite: 'leap',
    fall: 'flatten',
  }
  assert.ok(isGel(f))
  const next = gelRecipe(f)
  assert.equal(f.parts[0].boxes.length, 1)
  assert.equal(next.parts[0].boxes.length, 14)
  assert.equal(Math.min(...next.parts[0].boxes.map((b) => b[0][1])), 0)
  assert.equal(next.bite, f.bite)
  const bird = { ...f, fall: 'topple' as const }
  assert.equal(gelRecipe(bird), bird)
})
