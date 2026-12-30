import { ok, test } from '@yaks/testing'
import { portal } from './bits.ts'

test('the arch leaves both single and double doors clear', () => {
  for (let wide of [.75, 1, 1.5, 2, 3]) {
    for (let { at: [x, y], size: [w, h], turn } of portal(wide, 2.25, 0, 0)) {
      let a = turn?.[2] ?? 0,
        c = Math.abs(Math.cos(a)),
        s = Math.abs(Math.sin(a))
      ok(
        Math.abs(x) - (w * c + h * s) / 2 >= wide / 2 ||
          y - (h * c + w * s) / 2 >= 2.25,
      )
    }
  }
})
