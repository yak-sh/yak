/**
 * What is on this page, as a list of its sections: an entry each, linking to
 * its section's anchor, the section in view wearing `Link-on` (and
 * `aria-current="location"`). It is drawn twice from the same entries: a
 * `List` for a column beside the page, and a `Menu`, a fold under one "On
 * this page" line, for a phone, which shows one of the two by its width.
 *
 * `contents(entries)` draws it from entries the caller has. Given none and a
 * `from` selector instead, it is an empty frame filled from the headings the
 * selector names: as the page is parsed, by the script `filling` draws after
 * them, so it paints filled, and in the browser for a page brought in place
 * (@yaks/ui/contents `fill`). Lighting the entry in view is the browser's
 * too (@yaks/ui/contents `watch`).
 *
 * @module
 */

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
    Summary: 'summary',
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
      hidden: from && !entries.length ? true : undefined,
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

/** What fills an empty contents list `nav` from the headings its
 * `data-contents` names under `root`, as source: each heading an anchor of
 * its own or one made from its words, unique on the page, and a list of
 * fewer than `FEW` hidden. Kept literal, since it runs inline as the page is
 * parsed (`filling`), where no helper a bundler adds is at hand. It fills as
 * @yaks/ui/contents `fill` does, which its test holds it to. */
export let FILL = String.raw`(nav, root) => {
  let from = nav.dataset.contents
  if (!from) return
  let doc = nav.ownerDocument
  let anchor = (words) => words.toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'section'
  let entries = [...root.querySelectorAll(from)]
    .filter((el) => !el.closest('dialog, details:not([open]), [hidden]'))
    .map((el) => {
      let label = (el.textContent || '').trim().replace(/\s+/g, ' ')
      if (!el.id) {
        let id = anchor(label), n = 1
        while (doc.getElementById(n == 1 ? id : id + '-' + n)) n++
        el.id = n == 1 ? id : id + '-' + n
      }
      return { id: el.id, label, sub: el.tagName == 'H3' }
    })
  for (let list of nav.querySelectorAll('.Contents_List')) {
    list.replaceChildren(...entries.map((e) => {
      let item = doc.createElement('li')
      item.className = e.sub ? 'Contents_Item Contents_Item-sub' : 'Contents_Item'
      let link = doc.createElement('a')
      link.className = 'Contents_Link'
      link.href = '#' + e.id
      link.textContent = e.label
      item.append(link)
      return item
    }))
  }
  nav.hidden = entries.length < ${FEW}
}`

/** The script that fills each empty contents list of its root (the nearest
 * `data-contents-root` around it, else the page) as the page is parsed:
 * drawn after the headings, so the page paints with its contents in place
 * rather than laying its columns out again once its modules load. */
export let filling = (): ReactElement => {
  let script: Record<string, unknown> = {
    dangerouslySetInnerHTML: {
      __html: `(() => {
  let at = document.currentScript
  let root = at.closest('[data-contents-root]') || document
  for (let nav of root.querySelectorAll('.Contents[data-contents]')) {
    (${FILL})(nav, root)
  }
})()`,
    },
  }
  return h('script', script)
}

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
