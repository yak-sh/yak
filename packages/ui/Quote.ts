/**
 * Words somebody said, set apart as theirs: the `Text` verbatim, then `By`,
 * the line saying who said them, when and where (its parts kept apart by a
 * dot), and `Note`, what somebody else wrote about them, muted and in
 * italics, so it is never read as the words themselves.
 *
 * `Quote-short` is a message quoted where something answers it: the first
 * line of its words, cut to one line, and who said them. Given an `href`, the
 * quote is a link to the words where they stand.
 *
 * @module
 */

import { Time } from './Time.ts'
import type { Sheet } from './sheet.ts'
import { Children, createElement as h } from 'react'
import { block, type Part, type Props } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

let Base = block('figure', 'Quote', {
  Text: 'blockquote',
  By: 'figcaption',
  Note: 'p',
  Sep: 'span',
})

let { By: Line, Sep } = Base

/** Words somebody said. */
export let Quote: Part & Record<'Text' | 'By' | 'Note', Part> = Object
  .assign(Base, {
    By: ({ children, ...p }: Props) =>
      h(
        Line,
        p,
        Children.toArray(children).flatMap((kid, i) =>
          i ? [h(Sep, { key: `sep${i}` }, '·'), kid] : [kid]
        ),
      ),
  })

/** What it is, in a line. */
export let description =
  'Words somebody said, verbatim: who said them, when and where.'

/** The words indented on a dim ground under a bar in the accent, the byline
 * muted and apart, the note muted and in italics. */
export let sheet = (c: Colors): Sheet => ({
  Quote: { gap: true },
  Quote_Text: { fg: c.text, bg: c.card, wrap: true, indent: 2 },
  Quote_By: { fg: c.muted, spaced: true, indent: 2 },
  Quote_Sep: { fg: c.dim },
  Quote_Note: { fg: c.muted, italic: true, wrap: true, indent: 2 },
})

let { Text, By, Note } = Quote

/** A quote with all it says of itself. */
export let specimens = (): Specimen[] => [
  [
    'Quote, Text, By, Note',
    h(
      Quote,
      {},
      h(Text, {}, "i'm talking about you porting endpoints i don't want!"),
      h(
        By,
        {},
        h('span', {}, 'Jeff'),
        h(Time, { at: '2026-08-27', written: true, timeZone: 'UTC' }),
        h('a', { href: '#s' }, 'S-21436'),
      ),
      h(Note, {}, 'the agent kept reporting the port was not running'),
    ),
  ],
  [
    'Quote-short, with an href',
    h(
      Quote,
      { mod: 'short', href: '#row' },
      h(Text, {}, 'hi, can you add a shopping list to the recipe box?'),
      h(By, {}, h('span', {}, 'You')),
    ),
  ],
]
