/**
 * A titled section of a page: its `Title` line, then a `Sub` saying what it
 * is about, then what it holds. The title line is one heading, so it stays
 * one line in a terminal too: the words, a `Count` of what the section holds,
 * a `Note`, and anything else the line offers (a button), all inside `Title`.
 * `Section-compact` stacks sections without a gap; `Title-compact` is a
 * small heading padded above and below.
 * A `Note-refused` says what went wrong there. A section never folds: what it
 * holds shows.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type ReactNode } from 'react'
import { block, type Part } from './el.ts'
import { withContents, withHeading } from './container.ts'
import type { Colors, Specimen } from './theme.ts'

type SectionParts = Part & Record<'Title' | 'Count' | 'Note' | 'Sub', Part>

let Parts: SectionParts = block(
  'section',
  'Section',
  {
    Title: 'h2',
    Count: 'span',
    Note: 'span',
    Sub: 'p',
  },
)
Parts.Title = withHeading(Parts.Title)

let Body = withContents(Parts)
let Titled: Part = ({ title, actions, children, ...props }) =>
  title == null && actions == null ? h(Body, { ...props, children }) : h(
    Body,
    props,
    h(Parts.Title, null, title as ReactNode, actions as ReactNode),
    children,
  )

/** A section with an optional title, actions, and empty state. */
export let Section: SectionParts = Object.assign(Titled, Parts)

/** What it is, in a line. */
export let description =
  'A titled part of a page: what it is about, then what it holds.'

/** A blank line after it, as the margin after it in a browser. */
export let sheet = (c: Colors): Sheet => ({
  Section: { gap: true },
  'Section-compact': { gap: false },
  'Section_Title-compact': { bold: true, gap: true, spaced: false },
  Section_Title: { fg: c.heading, spaced: true },
  Section_Count: { fg: c.muted, bold: false },
  Section_Note: { fg: c.muted, bold: false },
  'Section_Note-refused': { fg: c.negative },
  Section_Sub: { fg: c.muted },
})

let { Title, Count, Note, Sub } = Section

/** A section with all it says of itself, and one that went wrong. */
export let specimens = (): Specimen[] => [
  [
    'Section-compact, Title-compact',
    h(
      Section,
      { mod: 'compact' },
      h(Title, { mod: 'compact' }, 'Available · 2'),
      h(Sub, {}, 'Choose an item.'),
    ),
  ],
  [
    'Section, Title, Count, Note, Sub',
    h(
      Section,
      {},
      h(
        Title,
        {},
        'Properties',
        h(Count, {}, '4'),
        h(Note, {}, 'declared by @yaks/task'),
      ),
      h(Sub, {}, 'what a task holds'),
      h('p', null, 'What the section holds.'),
    ),
  ],
  [
    'Section, Title, Note-refused',
    h(
      Section,
      { empty: true },
      h(Title, {}, 'Links', h(Note, { mod: 'refused' }, "no entity 'T-0'")),
    ),
  ],
]
