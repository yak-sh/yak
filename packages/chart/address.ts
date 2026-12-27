// What a chart of days is, as data, and the address that carries it. Nothing
// here draws: a package that computes a chart imports this and stays small,
// and the door that draws it (./plot.ts) reads the address back.

/** Red, green and blue, 0 to 255. */
type Colour = readonly [number, number, number]

/** What a series' colour says of it, the same in every chart: work that came
 * `in`, work `done`, what was set `aside`, and the `line` drawn over them. */
export let COLOURS = {
  in: [86, 110, 240],
  done: [32, 164, 108],
  aside: [150, 158, 172],
  line: [232, 144, 10],
} as const satisfies Record<string, Colour>

/** A series' part in a chart. */
export type Role = keyof typeof COLOURS

/** A number a day, a day with none absent, with the number said large above
 * the chart (`head`, such as a total). */
export type Series = {
  name: string
  role: Role
  values: (number | undefined)[]
  head?: string
}

/** A chart: its days from `from` (YYYY-MM-DD), the bars of each, and a line. */
export type Plot = {
  title: string
  from: string
  bars: Series[]
  line?: Series
  /** The line counts minutes, said as a span (`1h12m`). */
  minutes?: boolean
  /** The last day is not over: its bars are outlined and marked "so far",
   * and the line stops the day before. */
  unfinished?: boolean
}

/// day(Date.parse('2026-11-20T04:00:00Z'), 'America/Detroit') -> '2026-11-19'
/// day(Date.parse('2026-11-20T04:00:00Z')) -> '2026-11-20'
/** A moment's date in a zone, as YYYY-MM-DD: a day ends when it does there. */
export let day = (t: number, zone = 'UTC'): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(t)

/// said(1234) -> '1,234'
/// said(72, true) -> '1h12m'
/// said(4560, true) -> '3d4h'
/** A number as a chart writes it: a count, or minutes as a span. */
export let said = (n: number, minutes = false): string => {
  if (!minutes) return Math.round(n).toLocaleString('en-US')
  let m = Math.round(n), h = Math.floor(m / 60), d = Math.floor(h / 24)
  return d
    ? `${d}d${h % 24 ? `${h % 24}h` : ''}`
    : h
    ? `${h}h${m % 60 ? `${m % 60}m` : ''}`
    : `${m}m`
}

// The most days and series an address may carry, and letters a name.
let DAYS = 62, MOST = 6, LONG = 48

/**
 * A chart as the query string its image is drawn from.
 *
 * ```ts
 * import { address, read } from '@yaks/chart/address'
 * import { equal } from '@yaks/testing'
 *
 * let plot = {
 *   title: 'Tasks',
 *   from: '2026-12-26',
 *   bars: [{ name: 'Filed', role: 'in' as const, values: [3, 1], head: '4' }],
 *   line: { name: 'Open', role: 'line' as const, values: [9, undefined] },
 *   unfinished: true,
 * }
 * equal(address(plot), 't=Tasks&d=2026-12-26&u=1&s=in~Filed~4~3,1&l=Open~~9,')
 * equal(read(new URLSearchParams(address(plot))), plot)
 * equal(read(new URLSearchParams('d=nope&s=in~a~~1')), undefined)
 * ```
 */
export let address = (plot: Plot): string => {
  let q = new URLSearchParams({ t: plot.title, d: plot.from })
  if (plot.unfinished) q.set('u', '1')
  if (plot.minutes) q.set('m', '1')
  let row = (s: Series) =>
    [s.name, s.head ?? '', s.values.map((v) => v ?? '').join(',')].join('~')
  for (let s of plot.bars) q.append('s', `${s.role}~${row(s)}`)
  if (plot.line) q.set('l', row(plot.line))
  return q.toString().replace(/%2C/g, ',').replace(/%7E/g, '~')
}

/** The chart a query string carries, or undefined for one that is not a
 * chart's. */
export let read = (q: URLSearchParams): Plot | undefined => {
  let from = q.get('d') ?? '', title = q.get('t') ?? ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !Date.parse(from)) return
  let bad = false
  let series = (text: string, line = false): Series => {
    let parts = text.split('~')
    if (line) parts.unshift('line')
    let [as, name = '', head = '', values = ''] = parts
    let list = values.split(',').map((v) =>
      v == '' ? undefined : /^\d{1,9}$/.test(v) ? Number(v) : NaN
    )
    bad ||= parts.length != 4 || !Object.hasOwn(COLOURS, as) ||
      name.length > LONG || head.length > LONG || list.length > DAYS ||
      list.some(Number.isNaN)
    return { name, role: as as Role, values: list, ...head ? { head } : {} }
  }
  let bars = q.getAll('s').map((text) => series(text))
  let line = q.has('l') ? series(q.get('l')!, true) : undefined
  let lengths = new Set(
    [...bars, ...line ? [line] : []].map((s) => s.values.length),
  )
  if (
    bad || !bars.length || bars.length > MOST || lengths.size != 1 ||
    title.length > LONG
  ) return
  return {
    title,
    from,
    bars,
    ...line ? { line } : {},
    ...q.get('m') ? { minutes: true } : {},
    ...q.get('u') ? { unfinished: true } : {},
  }
}
