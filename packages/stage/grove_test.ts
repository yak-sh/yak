// @ts-types="npm:@types/three@^0.186.0"
import { BoxGeometry, Color } from 'three'
import { test, throws } from '@yaks/testing'
import { grove, type Wash } from './grove.ts'

let wash: Wash = {
  mist: new Color(),
  shade: new Color(),
  light: new Color(),
  near: 1,
  far: 20,
  clock: 0,
  bands: 0,
  dapple: 0,
}
let box = new BoxGeometry()
test('refuse non-finite shader scales before drawing scenery', () => {
  throws(() => grove(box, [], { ...wash, grain: 0 }))
  throws(() =>
    grove(box, [], {
      ...wash,
      pools: [{ at: [1, 2, 3], color: wash.light, radius: NaN }],
    })
  )
})
