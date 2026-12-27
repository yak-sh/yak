// A chart of days, drawn as a PNG a mail client shows: each series' headline
// number in place of a dense axis, one line in a band of its own, and a few
// bars a day under it. It is drawn on nothing, in colours that read on a
// light page and a dark one. Everything it draws rides in its address
// (./address.ts), so the door that serves it (`serve`) reads nothing.

import { png } from '@yaks/blob/png'
import { COLOURS, type Plot, read, said } from './address.ts'
import {
  canvas,
  circle,
  type Colour,
  frame,
  rect,
  ring,
  stroke,
} from './raster.ts'
import { width, write } from './type.ts'

let INK: Colour = [122, 128, 140]
let STRONG: Colour = [104, 110, 124]
let DAY = 86_400_000
let MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

let after = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
let dated = (day: string) =>
  `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}`

// Laid out for a phone's width, and drawn three pixels a unit.
let W = 400, S = 3, PAD = 14, HEAD = 84, BAND = 52, TALL = 92, FOOT = 28

/** The chart as PNG bytes on a clear ground, 1200 pixels wide. */
export let draw = (plot: Plot): Promise<Uint8Array<ArrayBuffer>> => {
  let line = plot.line
  let roof = HEAD + (line ? BAND : 0) + 20, base = roof + TALL
  let on = canvas(W, base + FOOT, S)
  let n = Math.max(1, ...plot.bars.map((s) => s.values.length))
  write(on, plot.title, PAD, 25, {
    size: 15,
    colour: STRONG,
    weight: 'semibold',
  })
  write(
    on,
    `${dated(plot.from)} – ${dated(after(plot.from, n - 1))}`,
    W - PAD,
    25,
    {
      size: 11,
      colour: INK,
      align: 'right',
    },
  )

  // Each series' headline number, which is the legend too, spread evenly.
  let all = [...plot.bars, ...line ? [line] : []]
  let wide = all.map((s) =>
    Math.max(
      width(s.head ?? '', 20, 'semibold'),
      (s == line ? 14 : 11) + width(s.name, 12),
    )
  )
  let spare = W - 2 * PAD - wide.reduce((a, b) => a + b, 0)
  let gap = Math.min(36, spare / Math.max(1, all.length - 1))
  let x = PAD
  all.forEach((s, i) => {
    let colour = COLOURS[s.role]
    write(on, s.head ?? '', x, 59, { size: 20, colour, weight: 'semibold' })
    if (s == line) {
      on.fill([stroke([x, 72.5], [x + 10, 72.5], 1.8)], colour)
      on.fill([circle(x + 5, 72.5, 2.6)], colour)
      write(on, s.name, x + 14, 76, { size: 12, colour: INK })
    } else {
      on.fill([rect(x, 69, 7, 7)], colour)
      write(on, s.name, x + 11, 76, { size: 12, colour: INK })
    }
    x += wide[i] + gap
  })

  let slot = (W - 2 * PAD) / n
  let mid = (i: number) => PAD + (i + 0.5) * slot

  // The line, in its own band and on its own scale: a count between its
  // least and most, a span from nothing. It stops before a day that is not
  // over, which is a ring apart from it.
  if (line) {
    let colour = COLOURS.line
    let had = line.values.flatMap((v) => v == undefined ? [] : [v])
    let hi = Math.max(1, ...had), lo = plot.minutes ? 0 : Math.min(hi, ...had)
    let top = HEAD + 16, low = HEAD + BAND - 14
    let y = (v: number) =>
      hi == lo ? (top + low) / 2 : low - (low - top) * (v - lo) / (hi - lo)
    let done = plot.unfinished ? n - 1 : n
    let points = line.values.map((v, i): [number, number] | undefined =>
      v == undefined ? undefined : [mid(i), y(v)]
    )
    for (let i = 0; i + 1 < done; i++) {
      let a = points[i], b = points[i + 1]
      if (a && b) on.fill([stroke(a, b, 1.8)], colour)
    }
    let finished = points.slice(0, done)
    finished.forEach((p, i) => {
      let ends = !finished[i - 1] || !finished[i + 1]
      if (p && (ends || n <= 16)) on.fill([circle(p[0], p[1], 2.4)], colour)
    })
    // A number at each end, on the side of its point the line leaves free.
    let label = (i: number, toward: number, align: 'left' | 'right') => {
      let p = points[i], near = points[i + toward]
      if (!p) return
      let under = !!near && near[1] < p[1]
      write(
        on,
        said(line.values[i]!, plot.minutes),
        p[0] + (align == 'left' ? -3 : 3),
        p[1] + (under ? 14 : -6),
        { size: 11, colour, weight: 'semibold', align },
      )
    }
    let first = finished.findIndex(Boolean)
    let end = finished.findLastIndex(Boolean)
    if (first >= 0) label(first, 1, 'left')
    let now = plot.unfinished ? points[n - 1] : undefined
    if (now) {
      on.fill(ring(now[0], now[1], 3, 1.1), colour)
      label(n - 1, -1, 'right')
    } else if (end > first) label(end, -1, 'right')
  }

  // The bars, to one scale, with their largest number on a rule at the top.
  let most = Math.max(
    1,
    ...plot.bars.flatMap((s) => s.values.map((v) => v ?? 0)),
  )
  on.fill([rect(PAD, roof - 0.5, W - 2 * PAD, 0.5)], INK, 0.3)
  on.fill([rect(PAD, base, W - 2 * PAD, 0.75)], INK, 0.7)
  write(on, said(most), PAD, roof - 5, { size: 11, colour: INK })
  let group = plot.bars.length || 1
  let bar = Math.min(7, slot * 0.8 / group), space = Math.min(1, bar * 0.2)
  for (let i = 0; i < n; i++) {
    let left = PAD + i * slot + (slot - group * bar) / 2
    let open = plot.unfinished && i == n - 1
    plot.bars.forEach((s, k) => {
      let v = s.values[i] ?? 0
      if (v <= 0) return
      let h = Math.max(1, v / most * TALL), x = left + k * bar
      let colour = COLOURS[s.role]
      if (!open) return on.fill([rect(x, base - h, bar - space, h)], colour)
      on.fill([rect(x, base - h, bar - space, h)], colour, 0.22)
      on.fill(frame(x, base - h, bar - space, h, 0.7), colour)
    })
  }

  // The days, a week apart back from the last; a day not over says so.
  let foot = base + 15
  let so = 'today, so far'
  if (plot.unfinished) {
    write(on, so, W - PAD, foot, {
      size: 11,
      colour: STRONG,
      weight: 'semibold',
      align: 'right',
    })
  }
  let taken = plot.unfinished ? W - PAD - width(so, 11, 'semibold') - 6 : W
  for (let i = n - 1 - (plot.unfinished ? 1 : 0); i >= 0; i -= 7) {
    let text = dated(after(plot.from, i)), w = width(text, 11)
    let x = Math.max(PAD + w / 2, Math.min(W - PAD - w / 2, mid(i)))
    if (x + w / 2 > taken) continue
    write(on, text, x, foot, { size: 11, colour: INK, align: 'middle' })
  }
  return png(on.w, on.h, on.px)
}

/** A drawn chart as a response, kept by any cache for good: the same address
 * always draws the same image. */
export let image = async (plot: Plot): Promise<Response> =>
  new Response(await draw(plot), {
    headers: {
      'content-type': 'image/png',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  })

/** Answer a request for a chart: the image its query string draws, or 400
 * for an address that is not a chart's. */
export let serve = (url: URL): Promise<Response> | Response => {
  let plot = read(url.searchParams)
  return plot ? image(plot) : new Response('not a chart', { status: 400 })
}
