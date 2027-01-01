// A view scales sheets of explored ground. Each chunk's fixed-detail pixels
// are copied once; no charting, resampling or image loading happens on zoom.
import { chartVersion, dressView, groundCoverage, groundView } from './grown.ts'
import { chartsheet } from '@yaks/voxel/chartsheet'
import type { Chart } from '@yaks/voxel/chartbook'
import { SIZE, type Spot } from './levels.ts'
import type { Box } from './mapview.ts'
import { chartMayShow } from './mapfog.ts'
import { CHUNK } from './terrain.ts'

let sheets = () =>
  chartsheet(SIZE, () => {
    let image = document.createElement('canvas')
    image.width = image.height = SIZE
    let ctx = image.getContext('2d')!
    return {
      image,
      put: (px: Uint8ClampedArray<ArrayBuffer>, x: number, z: number) =>
        ctx.putImageData(new ImageData(px, CHUNK, CHUNK), x, z),
    }
  })
let compose = sheets(), version = chartVersion

/** Hand `show` the explored ground in view, then again as what stands on it is
 * laid over, until the view is no longer `wanted`. */
export let groundImages = async (
  box: Box,
  known: ReadonlySet<string>,
  wanted: () => boolean,
  show: (sheets: Chart<HTMLCanvasElement>[]) => void,
) => {
  if (!wanted() || !chartMayShow(box, known)) return
  if (version != chartVersion) {
    version = chartVersion
    compose = sheets()
  }
  // Capture this design's sheets; pending replies never paint into new ones.
  let paint = compose, asked = version
  let current = () => asked == chartVersion && wanted()
  let visible = (cell: Spot) => groundCoverage(cell, known)
  let draw = async () => {
    let charts = await groundView(box, visible)
    if (current()) show(paint(charts))
  }
  await draw()
  // A wide view lays many tiles, so what is done shows a few times a second.
  let last = performance.now(), owed = false
  await dressView(box, visible, current, () => {
    owed = true
    if (performance.now() - last < 250) return
    last = performance.now()
    owed = false
    draw().catch(reportError)
  })
  if (owed) await draw()
}
