/**
 * A series over time drawn as a chart: `<Sparkline from='2026-10-01'
 * values={[0, 2, 5]} noun='visit' />` beside a number, `<Columns … />` as wide
 * as the page. The marks are ./chart-marks.ts, which a server page renders
 * too. A page's listener that answers a pointer marks the point it is on
 * with `data-on` and `--at` on the chart, and says it in a `Chart_Tip`. A
 * terminal paints no SVG and reads its `Spark`.
 *
 * @module
 */

import { day } from './relative.ts'
import type { Sheet } from './sheet.ts'
import {
  cloneElement,
  createElement as h,
  type FunctionComponent,
  type ReactElement,
} from 'react'
import { columns, type Series, sparkline } from './chart-marks.ts'
import type { Colors, Specimen } from './theme.ts'

/** A line beside a number. */
export let Sparkline: FunctionComponent<Series> = (s) =>
  sparkline(h as never, s) as ReactElement | null

/** A column a day, as wide as the page. */
export let Columns: FunctionComponent<Series> = (s) =>
  columns(h as never, s) as ReactElement

/** What it is, in a line. */
export let description = 'A series over time, as a line or a column a day.'

/** Nothing of its own: a terminal does not draw it. */
export let sheet = (_: Colors): Sheet => ({})

let week = { from: '2026-10-01', values: [0, 2, 5, 3, 0, 8, 6], noun: 'visit' }

/** One of each, and a point a pointer is on. */
export let specimens = (): Specimen[] => [
  ['Chart-line, Chart_Line, Chart_End', h(Sparkline, week) as ReactElement],
  ['Chart-bars, Chart_Bar', h(Columns, week) as ReactElement],
  [
    'Chart_Mark, a day something changed',
    h(Columns, { ...week, marks: [4] }) as ReactElement,
  ],
  [
    'Chart[data-on], Chart_Tip',
    h(
      'div',
      null,
      cloneElement(
        columns(h as never, week) as ReactElement<Record<string, unknown>>,
        {
          'data-on': '',
          style: { '--at': '50%' },
        },
      ),
      h(
        'span',
        { className: 'Chart_Tip', style: { position: 'static' } },
        `${day('2026-10-04', 'UTC')}: 3 visits`,
      ),
    ),
  ],
]
