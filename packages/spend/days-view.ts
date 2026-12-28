/** Dollars a day by what sold them, by who covered them and by whose work
 * spent them. @module */
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { Card, type Col } from '@yaks/ui/parts'
import { type ByDay, columns, series, sparkline, summed } from '@yaks/ui/chart'
import { day } from '@yaks/ui/relative'
import { dollars } from '@yaks/text/money'
import {
  DAY,
  DAYS,
  facts,
  link,
  note,
  pct,
  row,
  section,
  table,
  total,
} from './ui-parts.ts'
import type { Asked, Attributed, Payer } from './ui.ts'

// The first day any of these maps holds.
let firstOf = (maps: (ByDay | undefined)[]) =>
  maps.flatMap((m) => Object.keys(m ?? {})).sort()[0] ?? null

// ---- each day ---------------------------------------------------------------

// A line's dollars over the window: the last 30 and 7 days, today, and the
// line of its days, the lines that spent most first.
type Line = { name: string; said?: ReactNode; days: ByDay }
let byLine = (lines: Line[], now: number) =>
  lines
    .map((l) => ({ ...l, n: total(l.days, now) }))
    .filter((l) => l.n)
    .sort((a, b) => b.n - a.n)
    .map(({ name, said, days, n }) =>
      row(said ?? name, [
        dollars(n),
        dollars(total(days, now, 7)),
        dollars(total(days, now, 1)),
        sparkline(h as never, {
          ...series(days, DAYS, now),
          money: true,
        }) as ReactElement,
      ], [
        name,
        n,
        total(days, now, 7),
        total(days, now, 1),
        n,
      ])
    )

let bySeller = (
  byDay: Record<string, ByDay>,
  names: Record<string, string>,
  now: number,
) =>
  byLine(
    Object.entries(byDay).map(([source, days]) => ({
      name: names[source] ?? source,
      days,
    })),
    now,
  )

// Each person's work, in whichever space they did it, and what no person's
// work spent: for watching who uses what,
// while each space's budget and bill stay its own.
export let byWho = (
  { people, nobody }: Attributed,
  names: Map<string, string>,
  base: string,
  now: number,
) => {
  let lines: Line[] = Object.entries(people).map(([eid, days]) => {
    let name = names.get(eid)
    return name
      ? { name, said: link(`${base}/${eid}`, name), days }
      : { name: 'Someone not in the directory', days }
  })
  let rows = byLine([...lines, { name: NOBODY, days: nobody }], now)
  return section(
    'By person',
    rows.length
      ? table(
        ['name', 'num', 'num', 'num', null],
        ['Person', '30 days', '7 days', 'Today', 'Each day'],
        rows,
      )
      : null,
    note(
      `Each dollar is the work of the person in the Operator conversation, the one who built, or the app's caller, in whichever space it was spent. ${NOBODY} is what no person started (an app's own automation, a sweep), and what was spent before spends named a person.`,
    ),
  )
}
let NOBODY = 'No person’s work'

export let daily = (
  spaces: Payer[],
  asked: Asked[],
  names: Record<string, string>,
  now: number,
) => {
  let spend = summed(spaces.map((s) => s.trend?.spend))
  let sources: Record<string, ByDay> = {}
  for (let s of spaces) {
    for (let [k, v] of Object.entries(s.trend?.sources ?? {})) {
      sources[k] = summed([sources[k], v])
    }
  }
  let since = firstOf(Object.values(sources))
  let shown = (day: string) => !!since && day >= since
  let recorded = Object.entries(spend).filter(([d]) => shown(d))
    .reduce((a, [, n]) => a + n, 0)
  let paid = Object.entries(summed(spaces.map((s) => s.trend?.paid)))
    .filter(([d]) => shown(d) && d >= ymd(now - (DAYS - 1) * DAY))
    .reduce((a, [, n]) => a + n, 0)
  let models: Record<string, ByDay> = {}
  for (let a of asked) {
    if (a.spending instanceof Error) continue
    for (let [d, by] of Object.entries(a.spending.days)) {
      for (let [p, n] of Object.entries(by)) {
        models[p] = summed([models[p], { [d]: n }])
      }
    }
  }
  let heads = ['', '30 days', '7 days', 'Today', 'Each day']
  let cols: Col[] = ['name', 'num', 'num', 'num', null]
  return section(
    'Each day',
    facts([
      [
        '30 days, with holds',
        dollars(total(spend, now)),
      ],
      ['Spent this month', dollars(spaces.reduce((a, s) => a + s.month, 0))],
      [
        'Held by calls still running',
        dollars(spaces.reduce((a, s) => a + (s.held ?? 0), 0)),
      ],
      [
        'Estimated this month, not counted',
        dollars(spaces.reduce((a, s) => a + (s.estimated ?? 0), 0)),
      ],
      ...since
        ? [
          [
            `Covered by paying plans since ${day(since)}`,
            `${dollars(paid)} of ${dollars(recorded)} (${pct(paid, recorded)})`,
          ],
          [
            'Given by the platform',
            `${dollars(recorded - paid)} (${pct(recorded - paid, recorded)})`,
          ],
        ] as [string, string][]
        : [],
    ]),
    h(
      Card,
      { as: 'div' },
      columns(h as never, { ...series(spend, DAYS, now), money: true }),
    ),
    since
      ? table(
        cols,
        ['By source', ...heads.slice(1)],
        bySeller(sources, names, now),
      )
      : null,
    note(
      since
        ? `By source and by who covered it since ${
          day(since)
        }; before that each day's total alone was recorded.`
        : "Each day's dollars by source and by who covered them are recorded from this deploy on; before it only each day's total was.",
    ),
    Object.keys(models).length
      ? table(
        cols,
        ['The Operator’s model calls', ...heads.slice(1)],
        bySeller(models, names, now),
      )
      : null,
  )
}

let ymd = (t: number) => new Date(t).toISOString().slice(0, 10)
