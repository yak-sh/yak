import { equal, test } from '@yaks/testing'
import sharp from 'sharp'
import { png } from './icon.ts'

// A mark drawn off-centre in a wide margin: a 10 by 20 red block on 64 px.
let mark = async () =>
  new Uint8Array(
    await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    }).composite([{
      input: {
        create: { width: 10, height: 20, channels: 4, background: '#f00' },
      },
      left: 4,
      top: 30,
    }]).png().toBuffer(),
  )

test('an icon is the mark cropped to what it draws, centred on a clear square', async () => {
  let icon = await png(await mark(), 16)
  let { data, info } = await sharp(icon).raw().toBuffer({
    resolveWithObject: true,
  })
  equal([info.width, info.height, info.channels], [16, 16, 4])
  let alpha = (x: number, y: number) => data[(y * 16 + x) * 4 + 3]
  // Full height, half the width, with clear margins left and right.
  equal([alpha(8, 0), alpha(8, 15), alpha(0, 8), alpha(15, 8)], [
    255,
    255,
    0,
    0,
  ])
})
