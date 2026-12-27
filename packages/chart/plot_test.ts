import { equal, ok, test } from '@yaks/testing'
import { sizeOf } from '@yaks/blob'
import { draw, serve } from './plot.ts'
import { canvas, frame, rect } from './raster.ts'
import { width, write } from './type.ts'

let plot = {
  title: 'Tasks',
  from: '2026-12-01',
  bars: [{ name: 'Filed', role: 'in' as const, values: [3, 1, 4] }],
}

test('a chart is a PNG 1200 pixels wide, taller with a line', async () => {
  equal(sizeOf(await draw(plot)), { w: 1200, h: 672 })
  let line = { name: 'Open', role: 'line' as const, values: [9, 8, 7] }
  equal(sizeOf(await draw({ ...plot, line, unfinished: true })), {
    w: 1200,
    h: 828,
  })
})

test('an address that is not a chart is answered 400', async () => {
  equal((await serve(new URL('https://c.test/chart.png?d=nope'))).status, 400)
})

test('a fill covers whole pixels wholly and an edge pixel by its share', () => {
  let on = canvas(4, 2)
  on.fill([rect(1, 0, 1.5, 2)], [10, 20, 30])
  equal([...on.px.slice(0, 16)], [
    ...[0, 0, 0, 0],
    ...[10, 20, 30, 255],
    ...[10, 20, 30, 128],
    ...[0, 0, 0, 0],
  ])
})

test('a frame leaves its middle clear', () => {
  let on = canvas(6, 6)
  on.fill(frame(0, 0, 6, 6, 1), [9, 9, 9])
  equal(on.px[3], 255)
  equal(on.px[(2 * 6 + 2) * 4 + 3], 0)
})

test('words are drawn where they are set, as wide as they measure', () => {
  let on = canvas(40, 12)
  write(on, '10', 38, 10, { size: 10, colour: [1, 2, 3], align: 'right' })
  let inked = (x: number) =>
    Array.from({ length: 12 }, (_, y) => on.px[(y * 40 + x) * 4 + 3])
      .some(Boolean)
  let cols = Array.from({ length: 40 }, (_, x) => x).filter(inked)
  ok(cols.at(-1)! <= 38 && cols.at(-1)! >= 36)
  ok(cols[0] >= Math.floor(38 - width('10', 10)))
})
