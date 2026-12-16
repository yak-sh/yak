/**
 * What most people never need, folded under one line that says so: a
 * `details` whose `More.Summary` is that line, pressed to open it, and its
 * `More.Body` what it holds. Whether it starts open is the caller's.
 *
 * `More-row` is a row of a list that opens in place: its line in the text's
 * ink across the row, its last part (a time) at the far side, and what it
 * holds under a rule. A `Rows.Name` with `line` wraps once the row opens.
 *
 * `More-quiet` is a step in a conversation: a muted line with a chevron after it,
 * and what it holds under a rule, at the size it is drawn. `More-on` is one
 * still running and `More-no` one that did not work. A fold in a fold is the
 * same fold.
 *
 * `More.Mark` is a second way to open a fold, drawn outside it: a button,
 * such as a phone mark inside a message's words, which leaves the words
 * ordinary text to select and copy. What it opens is its caller's; it wears
 * the accent while `aria-expanded` says the fold is open.
 *
 * @module
 */

import { DisclosureMark } from './DisclosureMark.ts'
import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { block, type DrawBlock, drawBlock, type Part } from './el.ts'
import type { Colors, Native, Specimen } from './theme.ts'
import { Field } from './Field.ts'
import { Dot } from './Dot.ts'
import { Rows } from './Rows.ts'
import { Stamp } from './Stamp.ts'
import { Time } from './Time.ts'

let tags = {
  Summary: 'summary',
  Body: 'div',
  Mark: 'button',
  Label: 'p',
  Value: 'span',
}

/** A fold and what it holds. */
export let More: Part & Record<keyof typeof tags, Part> = block(
  'details',
  'More',
  {
    ...tags,
    Summary: DisclosureMark.Summary,
    Mark: DisclosureMark,
  },
)

/** The same fold for a host that draws DOM nodes directly. */
export let drawMore: DrawBlock<keyof typeof tags> = drawBlock(
  'details',
  'More',
  tags,
  { Summary: 'DisclosureMark', Mark: 'DisclosureMark' },
)

/** What it is, in a line. */
export let description =
  'What most people never need, folded under one line that says so.'

/** What it holds is indented under its line. */
export let sheet = (_c: Colors): Sheet => ({
  More_Body: { indent: 2 },
})

let fold = (open: boolean) =>
  h(
    More,
    { open },
    h(More.Summary, null, 'Advanced options'),
    h(
      More.Body,
      {},
      h('p', null, 'The name its code reads the key by.'),
      h(Field, { placeholder: 'e.g. WEATHER_API', value: 'WEATHER_API' }),
    ),
  )

let step = (mod: string[], open: boolean) =>
  h(
    More,
    { mod, open },
    h(More.Summary, {}, 'Read the file'),
    h(
      More.Body,
      {},
      h(More.Label, {}, 'What came back'),
      h(More.Value, {}, 'The file contents.'),
    ),
  )

let row = (mod: string[], says: string, at: string, open = false) =>
  h(
    Rows.Item,
    null,
    h(
      More,
      { mod: 'row', open },
      h(
        More.Summary,
        null,
        h(Dot, { mod, role: 'img', 'aria-label': mod[1] }),
        h(Rows.Name, { mod: 'line' }, says),
        h(
          Stamp,
          null,
          h(Time, { at, now: 1794238920000, timeZone: 'UTC', short: true }),
        ),
      ),
      h(More.Body, null, h('p', null, says + ' Its whole report.')),
    ),
  )

/** Folded, open, rows, a step in each tone, and a mark beside an open one. */
export let specimens = (): Specimen[] => [
  ['More', fold(false)],
  ['More, open, Body', fold(true)],
  [
    'More-row',
    // a list of rows takes the width it is given, as a pane's
    h(
      Rows,
      { style: { width: '22rem', maxWidth: '100%' } },
      row(
        ['check', 'positive'],
        'Fixed the website: the module script loads again after a release.',
        '2026-11-09T13:20:00Z',
        true,
      ),
      row(
        ['active'],
        'Looking into why the map loads slowly when you open it on your phone',
        '2026-11-09T15:30:00Z',
      ),
      row(
        ['cross', 'negative'],
        'Could not reach the weather service',
        '2026-11-06T15:42:00Z',
      ),
    ),
  ],
  ['More-quiet', step(['quiet'], true)],
  ['More-quiet More-on', step(['quiet', 'on'], false)],
  ['More-quiet More-no', step(['quiet', 'no'], false)],
  [
    'More, Mark',
    h(
      'div',
      null,
      h(
        'p',
        null,
        h(More.Mark, { type: 'button', 'aria-expanded': 'true' }, '☎'),
        ' Any errors?',
      ),
      step(['quiet'], true),
    ),
  ],
]

/** The same interface on a native host. */
export let native = (_c: Colors): Native => ({
  More_Body: { gap: 6 },
  'More-on': { opacity: 0.8 },
  'More-no': { opacity: 0.9 },
})
