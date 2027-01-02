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
 * `SideNav.Group` is a link with pages of its own listed under it: the link,
 * a `SideNav.Toggle` over its end, and the `SideNav.Tree` of their links,
 * `hidden` while closed. The link is `Link-within` while one of its pages is
 * the current one, and is lit in that page's place where the tree does not
 * show, closed or on a rail.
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
import sliders from 'lucide/dist/esm/icons/sliders-horizontal.mjs'
// @ts-types="./lucide.d.ts"
import receipt from 'lucide/dist/esm/icons/receipt.mjs'
import type { IconNode } from 'lucide'
import { block, el, type Part } from './el.ts'
import { toggle } from './DisclosureMark.ts'
import { navigationTab } from './Surface.ts'
import { Icon } from './Icon.ts'
import { Identity } from './Identity.ts'
import type { Colors, Native, Specimen } from './theme.ts'

/** What a person makes by hand where a list of them stands: a `kind` of the
 * vocabulary, called `name` where a person knows it by another word. A kind
 * with its own way to be made opens `href`; any other opens the host's entity
 * builder, started on that kind. */
export type Makes = { kind: string; name?: string; href?: string }

/** What one line of a sidebar says, as a package offers it. */
export type Line = {
  href: string
  label: string
  icon: IconNode
  /** What the page a line opens holds, where the host draws that page from
   * the line: the rows `query` finds, under the page part `view` draws, or
   * that part alone. `search` names the part drawn as the page's search, in
   * its title bar; without one, a page of rows is searched by the host's.
   * `routed` says the page asks its own package's `./routes`, so a host that
   * composes the package without them offers no line to it. `makes` is what
   * a person adds to the list, offered as New in its title bar; a list of
   * things nobody makes by hand says none. */
  page?: {
    query?: string
    view?: string
    search?: string
    routed?: boolean
    makes?: Makes
  }
  /** The components that page cannot be read without. A host whose store
   * declares only some of a package's words leaves out a line whose own are
   * missing. */
  needs?: string[]
}

/** A side navigation. The light behind a link can lift and fade while
 * its contents and hit area stay in place. */
export let SideNav:
  & Part
  & Record<
    | 'Link'
    | 'Mark'
    | 'Label'
    | 'Note'
    | 'Rule'
    | 'Edge'
    | 'Group'
    | 'Toggle'
    | 'Tree',
    Part
  > = Object
    .assign(
      block('nav', 'SideNav', {
        Mark: 'span',
        Label: 'span',
        Note: 'span',
        Rule: 'hr',
        Edge: 'aside',
        Group: 'div',
        Tree: 'div',
      }),
      {
        Link: navigationTab(el('a', 'SideNav_Link')),
        Toggle: toggle(el('button', 'SideNav_Toggle')),
      },
    )

export { selectSideLink } from './side-nav.ts'

/** What it is, in a line. */
export let description =
  "A column of links to a place's pages, the one you are on lit."

/** A link is a line of its own; the one you are on stands out. */
export let sheet = (c: Colors): Sheet => ({
  SideNav_Link: { block: true, fg: c.muted },
  'SideNav_Link-hover': { fg: c.text },
  'SideNav_Link-on': { fg: c.text, bold: true },
  SideNav_Note: { block: true, fg: c.muted },
  SideNav_Rule: { fg: c.border2 },
  'SideNav_Link-within': { fg: c.text },
  SideNav_Toggle: { fg: c.muted },
  SideNav_Tree: { indent: 2 },
})

let { Link, Mark, Label, Note, Rule, Edge, Group, Toggle, Tree } = SideNav

// A link over its own pages, one of them the page you are on.
let grouped = (open: boolean) =>
  h(
    'div',
    { className: 'SideNav_Panel', style: { display: 'flex' } },
    h(
      Edge,
      {
        style: {
          flex: '0 1 15rem',
          padding: 'var(--half-gap)',
          '--nav-inset': 'var(--half-gap)',
        },
      },
      h(
        SideNav,
        { mod: 'column', 'aria-label': open ? 'Open group' : 'Closed group' },
        h(
          Link,
          { href: '#SideNav' },
          h(Mark, {}, h(Icon, { of: grid })),
          h(Label, null, 'Dashboard'),
        ),
        h(
          Group,
          {},
          h(
            Link,
            { href: '#SideNav', mod: 'within', 'aria-current': 'true' },
            h(Mark, {}, h(Icon, { of: sliders })),
            h(Label, null, 'Manage'),
          ),
          h(Toggle, {
            type: 'button',
            'aria-label': 'Manage pages',
            'aria-expanded': open,
          }),
          h(
            Tree,
            { role: 'group', 'aria-label': 'Manage', hidden: !open },
            ...([['Apps', grid], ['People', users], [
              'Billing',
              receipt,
            ]] as const).map(([label, icon], i) =>
              h(
                Link,
                {
                  href: '#SideNav',
                  mod: i == 1 && 'on',
                  'aria-current': i == 1 ? 'page' : undefined,
                },
                h(Mark, {}, h(Icon, { of: icon })),
                h(Label, null, label),
              )
            ),
          ),
        ),
      ),
    ),
    h('div', {
      className: 'SideNav_Page',
      style: { flex: 1, padding: 'var(--gap)' },
    }, 'People'),
  )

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

/** A link on a phone is a row a thumb can hit; the one you are on is raised. */
export let native = (c: Colors): Native => ({
  Surface_Selection: { display: 'none' },
  SideNav: { gap: 2 },
  SideNav_Link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: 10,
    color: c.text,
    fontSize: 16,
  },
  'SideNav_Link-on': { backgroundColor: c.card, fontWeight: '700' },
  'SideNav_Link-within': { fontWeight: '700' },
  SideNav_Mark: {
    display: 'flex',
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  SideNav_Label: { display: 'flex', flex: 1 },
  SideNav_Note: { display: 'flex', fontSize: 13, color: c.muted },
  SideNav_Rule: { height: 1, marginVertical: 4, backgroundColor: c.border },
  SideNav_Group: { gap: 2 },
  SideNav_Toggle: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 48,
    height: 44,
    paddingVertical: 0,
    paddingHorizontal: 0,
    alignItems: 'center',
    justifyContent: 'center',
    color: c.muted,
    fontSize: 16,
  },
  SideNav_Tree: {
    marginLeft: 21,
    paddingLeft: 6,
    borderLeftWidth: 1,
    borderLeftColor: c.border2,
  },
})

/** Two groups, the page you are on in the first, one link under the
 * pointer; links whose marks differ, an app's picture and line glyphs, their
 * words in one column; and a rail, the column collapsed to its icons. */
export let specimens = (): Specimen[] => [
  [
    'SideNav-column, attached to a panel',
    h(
      'div',
      {
        className: 'SideNav_Panel',
        style: {
          display: 'flex',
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
        className: 'SideNav_Page',
        style: {
          flex: 1,
          padding: 'var(--gap)',
        },
      }, 'People'),
    ),
  ],
  ['SideNav-column, Group, Toggle, Tree', grouped(true)],
  ['SideNav-column, Group closed, Link-within', grouped(false)],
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
