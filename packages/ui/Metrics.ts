/**
 * The few numbers a page is about, side by side, each large over what it
 * counts: `Metrics` holds a `Metrics.Item` for each, its `Metrics.Value` over its
 * `Metrics.Label`, and under them, where there is one, a `Metrics.Note`: a
 * `Spark`, or a line of words. A value that needs watching wears
 * `Value-caution`; one saying something went wrong, `Value-negative`.
 *
 * `Metrics-plain` is the same numbers without tiles, at the text's size, for
 * a row of a list that has several to say.
 *
 * A browser sets as many to a line as fit, each a tile; a terminal gives each
 * a line of its own, the value first.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'
import { Spark } from './Spark.ts'

/** Numbers over what they count. */
export let Metrics: Part & Record<'Item' | 'Value' | 'Label' | 'Note', Part> =
  block('div', 'Metrics', {
    Item: 'div',
    Value: 'div',
    Label: 'div',
    Note: 'div',
  })

/** What it is, in a line. */
export let description =
  'The few numbers a page is about, side by side, each large over what it counts.'

/** The value says itself first and boldly, in its tone; what it counts is
 * muted. */
export let sheet = (c: Colors): Sheet => ({
  Metrics_Item: { block: true, spaced: true },
  Metrics_Value: { fg: c.text, bold: true },
  'Metrics_Value-caution': { fg: c.caution, bold: true },
  'Metrics_Value-negative': { fg: c.negative, bold: true },
  Metrics_Label: { fg: c.muted },
  Metrics_Note: { fg: c.muted },
})

let { Item, Value, Label, Note } = Metrics

/** Four numbers: one with a series under it, one to watch and one gone
 * wrong. */
export let specimens = (): Specimen[] => [
  [
    'Metrics, Item, Value, Label, Note, Value-caution, Value-negative',
    h(
      Metrics,
      {},
      h(Item, {}, h(Value, {}, '2'), h(Label, {}, 'workers')),
      h(
        Item,
        {},
        h(Value, {}, '14.2'),
        h(Label, {}, 'runs a second'),
        h(Note, {}, h(Spark, { values: [0, 2, 5, 9, 7, 4, 8, 12, 14, 11] })),
      ),
      h(Item, {}, h(Value, { mod: 'caution' }, '340'), h(Label, {}, 'waiting')),
      h(Item, {}, h(Value, { mod: 'negative' }, '12'), h(Label, {}, 'failed')),
    ),
  ],
  [
    'Metrics-plain',
    h(
      Metrics,
      { mod: 'plain', style: { inlineSize: '24rem', maxInlineSize: '100%' } },
      h(Item, {}, h(Value, {}, '76%'), h(Label, {}, 'used')),
      h(
        Item,
        {},
        h(Value, { mod: 'caution' }, '1 point ahead'),
        h(Label, {}, 'against an even pace'),
      ),
      h(
        Item,
        {},
        h(Value, {}, 'in 1d 17h'),
        h(Label, {}, 'resets'),
        h(Note, {}, 'Nov 9th, 2026, 6:00 AM'),
      ),
    ),
  ],
]
