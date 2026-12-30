import { denCanReach, HOME_SHIFT } from './den-reach.ts'

Deno.test('a neighbouring den beyond sight and relocation does not need to grow', () => {
  if (denCanReach(128, 128, 90, 128, -40, 45)) {
    throw new Error('Distant den was included')
  }
})

Deno.test('an eligible relocated home is never cut off at the edge of sight', () => {
  const within = 45, sight = 90, distance = sight + within + HOME_SHIFT
  if (!denCanReach(0, 0, sight, distance, 0, within)) {
    throw new Error('Tangency was excluded')
  }
  for (const x of [-80, 0, 240]) {
    for (const z of [-57, 0, 203]) {
      for (let i = 0; i < 24; i++) {
        for (let j = 0; j < 24; j++) {
          const a = i * Math.PI / 12, b = j * Math.PI / 12
          const hx = x + Math.cos(a) * (sight - .001),
            hz = z + Math.sin(a) * (sight - .001)
          const dx = hx + Math.cos(b) * (within + HOME_SHIFT),
            dz = hz + Math.sin(b) * (within + HOME_SHIFT)
          if (!denCanReach(x, z, sight, dx, dz, within)) {
            throw new Error('In-sight home was excluded')
          }
        }
      }
    }
  }
})
