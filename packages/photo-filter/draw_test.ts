import { equal, suite } from '@yaks/testing'
import { painter, type Picture, type Surface } from './draw.ts'
import { chosen } from './mod.ts'

// A canvas with a 2D context and no WebGL, as a browser without WebGL2 has.
// Drawing a picture copies its pixels; the tests draw at the picture's size.
type Fake = { width: number; height: number; pixels: Uint8ClampedArray }
let canvas = (): Fake => {
  let c = {
    width: 300,
    height: 150,
    pixels: new Uint8ClampedArray() as Uint8ClampedArray,
  }
  let flat = {
    drawImage: (from: Fake) => void (c.pixels = from.pixels.slice()),
    getImageData: () => ({ data: c.pixels.slice() }),
    putImageData: (image: { data: Uint8ClampedArray }) =>
      void (c.pixels = image.data),
  }
  return Object.assign(c, {
    getContext: (kind: string) => kind == '2d' ? flat : null,
  })
}
let { paint } = painter(canvas as unknown as () => Surface)
let picture = (width: number, height: number, ...rgba: number[]) =>
  ({ width, height, pixels: new Uint8ClampedArray(rgba) }) as unknown as Picture

suite('painting without WebGL', ({ it }) => {
  it('filters the picture on the CPU', () => {
    let target = canvas()
    paint(
      target as unknown as Surface,
      picture(2, 1, 255, 0, 0, 255, 9, 9, 9, 7),
      chosen('mono'),
    )
    equal([...target.pixels], [54, 54, 54, 255, 9, 9, 9, 7])
  })

  it('draws the picture as it is with no setting', () => {
    let target = canvas()
    paint(target as unknown as Surface, picture(1, 1, 255, 0, 0, 255))
    equal([...target.pixels], [255, 0, 0, 255])
  })

  it("sizes an unshown canvas to the picture, down to a side it's given", () => {
    let [whole, small] = [canvas(), canvas()]
    paint(whole as unknown as Surface, picture(8, 4))
    paint(small as unknown as Surface, picture(8, 4), null, { side: 4 })
    equal([whole.width, whole.height, small.width, small.height], [8, 4, 4, 2])
  })
})
