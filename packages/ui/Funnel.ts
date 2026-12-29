/**
 * How many got how far, drawn: a `Funnel.Step` for each step of a way, in
 * order, its `Funnel.Bar` as wide as its `share` (0 to 1) of the widest and
 * set in the middle, so the steps narrow as a funnel does. Each step says its
 * `Funnel.Label`, a word or two, before the bar and its `Funnel.Value` after
 * it; a `Funnel.Note` under the bar says what the bar cannot, such as its
 * share of the step before. A value given an `href` opens what it counts.
 *
 * `<Funnel><Funnel.Step share={0.4}><Funnel.Label>Signed up</Funnel.Label>
 * <Funnel.Bar /><Funnel.Value>8</Funnel.Value></Funnel.Step></Funnel>`
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type FunctionComponent } from 'react'
import { block, type Part, type Props } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

let Base = block('ol', 'Funnel', {
  Step: 'li',
  Label: 'span',
  Bar: 'span',
  Value: 'b',
  Note: 'span',
})
let Row = Base.Step

/** One step: its share of the widest, as its bar's width. */
let Step: FunctionComponent<Props & { share?: number }> = (
  { share = 0, style, ...rest },
) =>
  h(Row, {
    ...rest,
    style: {
      ...style as Record<string, unknown>,
      '--share': String(
        Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0)),
      ),
    },
  })

/** A way drawn as a funnel. */
export let Funnel:
  & Part
  & Record<'Label' | 'Bar' | 'Value' | 'Note', Part>
  & { Step: typeof Step } = Object.assign(Base, { Step })

/** What it is, in a line. */
export let description =
  'How many got how far: a bar a step, each as wide as its share, narrowing as a funnel.'

/** A terminal has no widths to draw a bar by: it says each step in a line. */
export let sheet = (c: Colors): Sheet => ({
  Funnel_Step: { row: true, spaced: true },
  Funnel_Label: { fg: c.muted },
  Funnel_Bar: { hidden: true },
  Funnel_Value: { bold: true },
  Funnel_Note: { fg: c.muted },
})

let step = (
  label: string,
  n: number,
  of: number,
  note?: string,
  href?: string,
) =>
  h(
    Step,
    { key: label, share: n / of },
    h(Funnel.Label, {}, label),
    h(Funnel.Bar, {}),
    h(Funnel.Value, href ? { as: 'a', href } : {}, String(n)),
    note ? h(Funnel.Note, {}, note) : null,
  )

/** A week of visitors, the last step reached by nobody, and a value that
 * opens what it counts. */
export let specimens = (): Specimen[] => [
  [
    'Funnel, Step, Label, Bar, Value, Note',
    h(
      Funnel,
      { 'aria-label': 'How far visitors got' },
      step('Came', 240, 240, undefined, '#'),
      step('Started', 36, 240, '15% of came'),
      step('Signed up', 9, 240, '25% of started'),
      step('Paid', 0, 240),
    ),
  ],
]
