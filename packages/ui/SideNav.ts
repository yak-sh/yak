/**
 * A column of links to one place's pages, beside the page they open: a
 * `SideNav.Link` each, the page you are on wearing `Link-on` (and, the
 * caller's, `aria-current="page"`), and a `SideNav.Rule` between groups of
 * them. A link's words are its `SideNav.Label`, beside its `SideNav.Mark`: the
 * slot its icon sits centered in, one width whatever the icon (a line glyph,
 * an app's picture), so every link's words start at one place. `SideNav-rail`
 * is the column collapsed to its icons: each label is still the link's
 * accessible text, only not shown, and the caller gives each link its label
 * in `data-tip` for the kit tooltip. Where there is no room beside the page (a
 * phone) the column is a row that wraps, its words shown, rail or not;
 * `SideNav-column` stays a column at every width. The same links make a
 * list of people or things pressed to open them (yaks.app's friends, a
 * space's members): a person's `Identity.Avatar` `small` in the mark, and
 * under the words a `SideNav.Note`, a quieter line cut to fit.
 * `SideNav.Edge` holds a whole sidebar when its edge must run past the
 * links. Give it `--nav-width` for the expanded width so its labels fold
 * at the same pace as the edge as it narrows to a rail. Mark the edge with
 * `data-folding` during a requested toggle. Set `--nav-inset` to the gutter
 * beside a `SideNav-column` so the current link can meet the panel. `SideNav-alone` leans against
 * no panel, as in a card, and keeps the current link a closed box.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
// @ts-types="./lucide.d.ts"
import grid from 'lucide/dist/esm/icons/layout-grid.mjs'
// @ts-types="./lucide.d.ts"
import users from 'lucide/dist/esm/icons/users.mjs'
// @ts-types="./lucide.d.ts"
import receipt from 'lucide/dist/esm/icons/receipt.mjs'
import { block, el, type Part, type Props } from './el.ts'
import { Icon } from './Icon.ts'
import { Identity } from './Identity.ts'
import type { Colors, Specimen } from './theme.ts'

let Row = el('a', 'SideNav_Link')

/** A side navigation. The light behind a link can lift and fade while
 * its contents and hit area stay in place. */
export let SideNav:
  & Part
  & Record<'Link' | 'Mark' | 'Label' | 'Note' | 'Rule' | 'Edge', Part> = Object
    .assign(
      block('nav', 'SideNav', {
        Mark: 'span',
        Label: 'span',
        Note: 'span',
        Rule: 'hr',
        Edge: 'aside',
      }),
      {
        Link: ({ children, ...props }: Props) =>
          h(
            Row,
            props,
            h('span', { className: 'SideNav_Light', 'aria-hidden': 'true' }),
            children,
          ),
      },
    )

export { selectSideLink } from './side-nav.ts'

/** What it is, in a line. */
export let description =
  "A column of links to a place's pages, the one you are on lit."

/** A link is a line of its own; the one you are on stands out. */
export let sheet = (c: Colors): Sheet => ({
  SideNav_Link: { block: true, fg: c.muted },
  SideNav_Light: { hidden: true },
  'SideNav_Link-hover': { fg: c.text },
  'SideNav_Link-on': { fg: c.text, bold: true },
  SideNav_Note: { block: true, fg: c.muted },
  SideNav_Rule: { fg: c.border2 },
})

let { Link, Mark, Label, Note, Rule, Edge } = SideNav

// An app's picture as a link leads with one: a filled square wider than a
// line glyph, which its mark holds to the glyphs' width.
let picture = {
  display: 'grid',
  placeItems: 'center',
  width: '100%',
  aspectRatio: '1',
  borderRadius: '.35rem',
  background: 'var(--accent)',
  color: 'var(--bg)',
  fontWeight: 800,
}

/** Two groups, the page you are on in the first, one link under the
 * pointer; links whose marks differ, an app's picture and line glyphs, their
 * words in one column; and a rail, the column collapsed to its icons. */
export let specimens = (): Specimen[] => [
  [
    'SideNav-column, attached to a panel',
    h(
      'div',
      {
        style: {
          display: 'flex',
          background: 'var(--surface-fill, var(--surface))',
        },
      },
      h(
        Edge,
        {
          style: {
            padding: 'var(--half-gap)',
            '--nav-inset': 'var(--half-gap)',
          },
        },
        h(
          SideNav,
          { mod: 'column', 'aria-label': 'Workspace' },
          h(Link, { href: '#SideNav', mod: 'hover' }, 'Apps'),
          h(
            Link,
            { href: '#SideNav', mod: 'on', 'aria-current': 'page' },
            'People',
          ),
          h(Link, { href: '#SideNav' }, 'Billing'),
        ),
      ),
      h('div', {
        style: {
          flex: 1,
          background: 'var(--bg-fill, var(--bg))',
          padding: 'var(--gap)',
        },
      }, 'People'),
    ),
  ],
  [
    'SideNav, Edge, Link, Link-on, Link-hover, Rule',
    h(
      Edge,
      {},
      h(
        SideNav,
        { 'aria-label': 'Settings' },
        h(
          Link,
          { href: '#SideNav', mod: 'on', 'aria-current': 'page' },
          'Apps',
        ),
        h(Link, { href: '#SideNav', mod: 'hover' }, 'People'),
        h(Link, { href: '#SideNav' }, 'Billing'),
        h(Rule, {}),
        h(Link, { href: '#SideNav' }, 'Profile'),
      ),
    ),
  ],
  [
    'SideNav-alone',
    h(
      SideNav,
      { mod: 'alone', 'aria-label': 'Contact options' },
      h(Link, { href: '#SideNav', mod: 'on', 'aria-current': 'page' }, 'Mail'),
      h(Link, { href: '#SideNav' }, 'Chat'),
    ),
  ],
  [
    'SideNav, Mark, Label',
    h(
      SideNav,
      { mod: 'alone', 'aria-label': 'Apps' },
      h(
        Link,
        { href: '#SideNav', mod: 'on', 'aria-current': 'page' },
        h(Mark, {}, h('span', { style: picture }, 'R')),
        h(Label, null, 'Recipes'),
      ),
      ...([['Manage', grid], ['People', users]] as const).map(([label, icon]) =>
        h(
          Link,
          { href: '#SideNav' },
          h(Mark, {}, h(Icon, { of: icon })),
          h(Label, null, label),
        )
      ),
    ),
  ],
  [
    'SideNav-column, Note',
    h(
      SideNav,
      { as: 'div', mod: ['alone', 'column'], 'aria-label': 'Friends' },
      ...([
        ['Ada Lovelace', 'Active 2 minutes ago'],
        ['Grace Hopper', 'You: see you at the mill tomorrow, bring the maps'],
      ] as const).map(([name, note], i) =>
        h(
          Link,
          { as: 'button', type: 'button', mod: i == 0 && 'hover' },
          h(
            Mark,
            {},
            h(Identity.Avatar, { mod: 'small', person: name }, name[0]),
          ),
          h(Label, null, name, h(Note, null, note)),
        )
      ),
    ),
  ],
  [
    'SideNav-rail, Label',
    h(
      SideNav,
      { mod: 'rail', 'aria-label': 'Settings' },
      ...([['Apps', grid], ['People', users], ['Billing', receipt]] as const)
        .map(([label, icon], i) =>
          h(
            Link,
            {
              href: '#SideNav',
              'data-tip': label,
              mod: i == 0 && 'on',
              'aria-current': i == 0 ? 'page' : undefined,
            },
            h(Mark, {}, h(Icon, { of: icon })),
            h(Label, null, label),
          )
        ),
    ),
  ],
]
