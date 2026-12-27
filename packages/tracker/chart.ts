// The digest's chart: bugs opened and fixed each day, the warnings that opened
// none, and the median time to fix of the day's fixes. It is one of
// @yaks/chart's, drawn as a PNG a mail client shows from its address alone,
// so whoever draws it reads nothing and needs no ticket. A letter sent before
// charts were shared still names its days the old way, and still draws.

import { address, image, type Plot, read, said } from '@yaks/chart'

/** One day of the chart: bugs opened (first seen or regressed) and fixed,
 * the warnings that opened none, and the median time to fix of that day's
 * fixes, in milliseconds. */
export type Day = {
  day: string
  opened: number
  fixed: number
  warned: number
  fix?: number
}

// The most days an old address may carry.
let MOST = 31

let after = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString()
    .slice(0, 10)

let middle = (all: number[]) => {
  let sorted = all.toSorted((a, b) => a - b)
  return sorted.length ? sorted[sorted.length >> 1] : undefined
}

/**
 * The chart of `days`. A last day that is not over is drawn `unfinished`.
 *
 * ```ts
 * import { plot } from '@yaks/tracker/chart'
 * import { equal } from '@yaks/testing'
 *
 * let drawn = plot([
 *   { day: '2026-11-19', opened: 3, fixed: 1, warned: 5, fix: 240_000 },
 *   { day: '2026-11-20', opened: 0, fixed: 2, warned: 0 },
 * ], true)
 * equal(drawn.bars[0], { name: 'Opened', role: 'in', values: [3, 0], head: '3' })
 * equal(drawn.line, { name: 'Median time to fix', role: 'line', values: [4, undefined], head: '4m' })
 * equal(drawn.unfinished, true)
 * ```
 */
export let plot = (days: Day[], unfinished = false): Plot => {
  let bars = (name: string, role: 'in' | 'done' | 'aside', k: keyof Day) => {
    let values = days.map((d) => Number(d[k]))
    return { name, role, values, head: said(values.reduce((a, b) => a + b, 0)) }
  }
  let fixes = days.map((d) =>
    d.fix == undefined ? undefined : Math.round(d.fix / 60_000)
  )
  let median = middle(fixes.flatMap((m) => m == undefined ? [] : [m]))
  return {
    title: 'Bugs',
    from: days[0]?.day ?? '',
    bars: [
      bars('Opened', 'in', 'opened'),
      bars('Fixed', 'done', 'fixed'),
      bars('Warnings', 'aside', 'warned'),
    ],
    line: {
      name: 'Median time to fix',
      role: 'line',
      values: fixes,
      ...median == undefined ? {} : { head: said(median, true) },
    },
    minutes: true,
    ...unfinished ? { unfinished } : {},
  }
}

/** A chart's days as the query string its image is drawn from. */
export let query = (days: Day[], unfinished = false): string =>
  address(plot(days, unfinished))

/// days(new URLSearchParams('d=2026-11-30&o=3,0&f=1,2&t=4,&w=5,0'))
///   -> [{ day: '2026-11-30', opened: 3, fixed: 1, warned: 5, fix: 240_000 }, { day: '2026-12-01', opened: 0, fixed: 2, warned: 0 }]
/// days(new URLSearchParams('d=2026-11-30&o=3&f=1&t='))
///   -> [{ day: '2026-11-30', opened: 3, fixed: 1, warned: 0 }]
/// days(new URLSearchParams('d=nope&o=1&f=1&t=')) -> undefined
/** The days an address from before charts were shared carries, or undefined
 * for one that is not such an address. */
export let days = (q: URLSearchParams): Day[] | undefined => {
  let first = q.get('d') ?? ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(first) || !Date.parse(first)) return
  if (!q.has('o')) return
  let list = (k: string) => (q.get(k) ?? '').split(',')
  let [o, f, t] = [list('o'), list('f'), list('t')]
  let w = q.has('w') ? list('w') : o.map(() => '0')
  if (
    o.length > MOST || f.length != o.length || t.length != o.length ||
    w.length != o.length
  ) return
  // Nine digits hold any count a day reaches, and minutes to fix in centuries.
  let count = (s: string) => /^\d{1,9}$/.test(s) ? Number(s) : NaN
  let out = o.map((s, i): Day => ({
    day: after(first, i),
    opened: count(s),
    fixed: count(f[i]),
    warned: count(w[i]),
    ...t[i] ? { fix: count(t[i]) * 60_000 } : {},
  }))
  let ok = (d: Day) =>
    ![d.opened, d.fixed, d.warned, d.fix ?? 0].some(Number.isNaN)
  return out.every(ok) ? out : undefined
}

/** Answer a request for a chart: the image its query string draws, any
 * chart of @yaks/chart's or an older letter's bug chart, or 400 for an
 * address that is neither. */
export let serve = (url: URL): Promise<Response> | Response => {
  let old = days(url.searchParams)
  let drawn = old ? plot(old) : read(url.searchParams)
  return drawn ? image(drawn) : new Response('not a chart', { status: 400 })
}
