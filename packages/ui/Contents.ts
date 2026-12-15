/**
 * What is on this page, as a list of its sections: an entry each, linking to
 * its section's anchor, the section in view wearing `Link-on` (and
 * `aria-current="location"`). It is drawn twice from the same entries: a
 * `List` for a column beside the page, and a `Menu`, a fold under one "On
 * this page" line, for a phone, which shows one of the two by its width.
 *
 * `contents(entries)` draws it from entries the caller has. A `from`
 * selector names the headings they are made from, which the browser makes
 * them from again for a page brought in place (@yaks/ui/contents `fill`); a
 * server finds them in its markup (@yaks/ui/contents-markup `filled`), so
 * the page paints with its contents in place rather than laying its columns
 * out again once they are filled. Of fewer than `FEW` such sections it is
 * hidden. Lighting the entry in view is the browser's (@yaks/ui/contents
 * `watch`).
 *
 * @module
 */

import { DisclosureMark } from './DisclosureMark.ts'
import type { Sheet } from './sheet.ts'
import { createElement as h, type ReactElement } from 'react'
import { block, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

/** A table of contents. */
export let Contents:
  & Part
  & Record<
    'Label' | 'List' | 'Item' | 'Link' | 'Menu' | 'Summary',
    Part
  > = block('nav', 'Contents', {
    Label: 'p',
    List: 'ul',
    Item: 'li',
    Link: 'a',
    Menu: 'details',
    Summary: DisclosureMark.Summary,
  })

/** One section: the anchor it is at, and its heading's words. A `sub` one
 * is a section within the one before it. */
export type Entry = { id: string; label: string; sub?: boolean }

/** What a contents list is drawn from: its entries, or the selector of the
 * headings the browser makes them from; `on` is the entry lit. */
export type Drawn = {
  entries?: Entry[]
  from?: string
  on?: string
  label?: string
  className?: string
  class?: string
}

let list = (entries: Entry[], on?: string) =>
  h(
    Contents.List,
    {},
    entries.map((e) =>
      h(
        Contents.Item,
        { key: e.id, mod: e.sub && 'sub' },
        h(Contents.Link, {
          href: `#${e.id}`,
          mod: e.id == on && 'on',
          'aria-current': e.id == on ? 'location' : undefined,
        }, e.label),
      )
    ),
  )

/** The contents of a page, drawn from its sections. */
export let contents = (
  { entries = [], from, on, label = 'On this page', ...at }: Drawn,
): ReactElement =>
  h(
    Contents,
    {
      className: at.className ?? at.class,
      'aria-label': label,
      'data-contents': from ?? '',
      hidden: from && entries.length < FEW ? true : undefined,
    },
    h(Contents.Label, {}, label),
    list(entries, on),
    h(
      Contents.Menu,
      {},
      h(Contents.Summary, {}, label),
      list(entries, on),
    ),
  )

/** Fewer sections than this need no contents: the page shows them all. */
export let FEW = 3

/** An anchor from a heading's words: lower case, a hyphen between words. */
export let anchor = (words: string): string =>
  words.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section'

/** An anchor for a heading of these words, unique among those `taken`: its
 * words', or those numbered from 2. */
export let fresh = (words: string, taken: (id: string) => boolean): string => {
  let id = anchor(words), n = 1
  while (taken(n == 1 ? id : `${id}-${n}`)) n++
  return n == 1 ? id : `${id}-${n}`
}

/** What hides a heading from the reader, so that it is no section: a closed
 * fold, a dialog, or anything else not drawn, around it or itself. */
export let UNSHOWN = 'dialog, details:not([open]), [hidden]'

/** What it is, in a line. */
export let description =
  'What is on this page, the section in view lit, a jump to any of it.'

/** A link a line, quiet until it is the section in view. */
export let sheet = (c: Colors): Sheet => ({
  Contents_Label: { bold: true },
  Contents_Link: { block: true, fg: c.muted },
  'Contents_Link-on': { fg: c.text, bold: true },
  'Contents_Item-sub': { indent: 2 },
  Contents_Menu: { hidden: true },
})

/** Parts of this guide, the second in view, and one within it. */
export let specimens = (): Specimen[] => [
  [
    'Contents, Label, List, Item, Item-sub, Link, Link-on, Menu, Summary',
    contents({
      on: 'SideNav',
      entries: [
        { id: 'Tabs', label: 'Tabs' },
        { id: 'SideNav', label: 'SideNav' },
        { id: 'Contents', label: 'Contents', sub: true },
        { id: 'Card', label: 'Card' },
      ],
    }),
  ],
]
