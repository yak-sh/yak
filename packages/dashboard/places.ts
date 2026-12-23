/**
 * The places an app offers in its sidebar, and how they are drawn: a line
 * ({@link Item}), a section of lines ({@link Section}), and the badge counting
 * what waits on a person ({@link Across}). Pure views over data: nothing here
 * makes a request or knows its host.
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import type { IconNode } from 'lucide'
// @ts-types="@yaks/ui/lucide"
import ArrowRight from 'lucide/dist/esm/icons/arrow-right.mjs'
// @ts-types="@yaks/ui/lucide"
import Ellipsis from 'lucide/dist/esm/icons/ellipsis.mjs'
// Each part by its own module: the parts' index brings every part along.
import { Badge } from '@yaks/ui/Badge'
import { Form } from '@yaks/ui/Form'
import { Icon } from '@yaks/ui/Icon'
import { IconButton } from '@yaks/ui/IconButton'
import { Identity } from '@yaks/ui/Identity'
import { SideNav } from '@yaks/ui/SideNav'
import { HOLD, NAMES, READY, WARM } from '@yaks/ui/navigate'
import { menuOf } from '@yaks/ux/context-menu'

/** A line's picture: what its mark's span and the `img` in it carry. */
export type Picture = {
  backdrop: Record<string, unknown>
  image: Record<string, unknown>
}

/** One line of a sidebar: a link, or a button posting a form (`submit`). */
export type Item = {
  href: string
  label: string
  controls?: string
  /** What the page it opens is called, where that is known here: the
   * page's title says it the moment the link is pressed (@yaks/ui/navigate
   * `NAMES`). */
  names?: string
  /** Whether its page is kept ready, fetched ahead once the page is drawn
   * (@yaks/ui/navigate `READY`): one its server is slow to answer. */
  ready?: boolean
  /** Whether its page is held as the browser idles (@yaks/ui/navigate
   * `HOLD`), as every page link's is unless it says not. */
  held?: boolean
  warm?: string
  icon: IconNode
  /** A picture drawn in place of the icon. */
  image?: Picture
  current?: boolean
  /** Something dragged would land on it. */
  over?: boolean
  /** The app the line opens, where it opens one: written on the link
   * (`data-side-app`) for the host's script to read. */
  app?: { slug: string }
  /** The id of the menu its right-click and long press open
   * (@yaks/ux/context-menu), which the host draws. */
  menu?: string
  /** How many there are, a plain number. */
  count?: number
  /** What `count` counts, where the browser counts it again: worn at none
   * too, hidden. */
  tally?: string
  /** The person whose initial stands in the icon's place. */
  avatar?: { person: string; name: string }
  /** The pages listed under it, its `SideNav.Group`. */
  items?: Item[]
  /** How many of the person's Updates wait on them in the space `slug`, or
   * across their spaces where it has none, on the red badge
   * (`acrossBadge`). */
  across?: Across
  submit?: boolean
  /** What a `submit` item's form posts besides its press. */
  fields?: Record<string, string>
  target?: '_self' | '_blank'
  /** What the page a line opens holds, where the host draws that page from
   * the line: the rows `query` finds, under the page part `view` draws, or
   * that part alone. */
  page?: { query?: string; view?: string }
}

/** Lines of a sidebar, with the heading over them where they have one. */
export type Section = {
  id: string
  label: string
  heading?: boolean
  fit?: boolean
  items: Item[]
  empty?: string
  /** Where its heading's arrow leads: the page of everything it lists. */
  all?: { href: string; label: string }
}

let glyph = (of: IconNode) => h(Icon, { of })

/** What an Updates badge counts: the person's Updates waiting in the space
 * `slug`, or in all their spaces where it has none, as the host has counted
 * them (`count`), where it has; and `plus`, those the page adds where it reads
 * them from elsewhere. */
export type Across = { slug?: string; count?: number; plus?: number }

/** The unread mark of the person's Updates (`Across`): hidden until there is
 * a count, and at none. It carries `data-across`, so a host's script can find
 * it and count it again. */
export let acrossBadge = (
  { slug = '', count, plus }: Across,
  cls?: string,
  mod?: 'corner',
): ReactNode => {
  let n = count == undefined ? 0 : count + (plus ?? 0)
  return h(
    Badge,
    {
      className: cls,
      mod,
      hidden: !n || undefined,
      'data-across': slug,
      'data-count': plus == undefined ? undefined : count,
      'data-plus': plus,
    },
    n || '',
  )
}

let mark = (at: Item) =>
  at.avatar
    ? h(
      Identity.Avatar,
      {
        mod: 'small',
        className: 'Sidebar_Person',
        person: at.avatar.person,
        'aria-hidden': 'true',
      },
      [...at.avatar.name][0].toUpperCase(),
    )
    : at.image
    ? h(
      'span',
      { className: 'Sidebar_Icon', ...at.image.backdrop },
      h('img', { ...at.image.image, width: 24, height: 24 }),
    )
    : glyph(at.icon)

/** One item's link, its form's button for a `submit` item, or its link over
 * the pages of its own (`items`). */
export let link = (at: Item): ReactNode => {
  let within = at.items?.some((i) => i.current)
  let key = `${at.href} ${at.label}`
  let node = h(
    SideNav.Link,
    {
      key,
      href: at.submit ? undefined : at.href,
      as: at.submit ? 'button' : 'a',
      type: at.submit ? 'submit' : undefined,
      'data-tip': at.label,
      [NAMES]: at.names,
      [READY]: at.ready || undefined,
      [HOLD]: at.held != false && !(at.submit || at.target || at.app) ||
        undefined,
      [WARM]: at.warm,
      'data-side-app': at.app ? JSON.stringify(at.app) : undefined,
      // An app's row is the app's on every page, though its link opens the
      // app beside whichever conversation shows: a swap keeps the row, its
      // image and its fit (@yaks/ui/navigate `morph`).
      'data-key': at.app?.slug,
      ...at.menu ? menuOf(at.menu) : {},
      mod: [at.current ? 'on' : within && 'within', at.over && 'over'],
      'aria-current': at.current ? 'page' : within ? 'true' : undefined,
      'aria-controls': at.controls,
      target: at.target,
      rel: at.target == '_blank' ? 'noopener' : undefined,
    },
    h(
      SideNav.Mark,
      {},
      mark(at),
    ),
    h(SideNav.Label, null, at.label),
    at.across
      ? acrossBadge(at.across, 'Sidebar_Count')
      : at.count != null
      ? h(Badge, {
        mod: 'quiet',
        className: 'Sidebar_Count',
        'data-tally': at.tally,
        hidden: at.tally && !at.count || undefined,
      }, at.count)
      : null,
  )
  if (at.items) {
    return h(
      SideNav.Group,
      { key },
      node,
      h(SideNav.Toggle, {
        type: 'button',
        'aria-label': `${at.label} pages`,
        'aria-expanded': !!within,
      }),
      h(
        SideNav.Tree,
        {
          role: 'group',
          'aria-label': at.label,
          hidden: !within || undefined,
        },
        at.items.map(link),
      ),
    )
  }
  return at.submit
    ? h(
      Form,
      { key, className: 'Sidebar_Form', method: 'post', action: at.href },
      Object.entries(at.fields ?? {}).map(([name, value]) =>
        h(Form.Hidden, { name, value })
      ),
      node,
    )
    : node
}

let more = () =>
  h(
    SideNav.Link,
    {
      as: 'button',
      type: 'button',
      className: 'Sidebar_More DisclosureMark',
      'data-tip': 'More',
      'aria-expanded': 'false',
      'data-fit-more': '',
      hidden: true,
    },
    h(SideNav.Mark, {}, glyph(Ellipsis)),
    h(SideNav.Label, { 'data-fit-label': '' }, 'More'),
  )

/** One section of links, under its heading where it has one. It carries its
 * `id` as `data-side-part`, for a host's script to replace it by. */
export let section = (at: Section, collapsed: boolean): ReactNode =>
  h(
    'div',
    { key: at.id, className: 'Sidebar_Section', 'data-side-part': at.id },
    at.heading
      ? h(
        'div',
        { className: 'Sidebar_Heading' },
        h('h3', { className: 'Sidebar_Group', id: at.id }, at.label),
        at.all
          ? h(IconButton, {
            mod: 'quiet',
            className: 'Sidebar_All',
            of: ArrowRight,
            href: at.all.href,
            type: undefined,
            label: at.all.label,
            'aria-label': at.all.label,
          })
          : null,
      )
      : null,
    at.items.length
      ? h(
        SideNav,
        {
          className: 'Sidebar_Nav',
          mod: ['column', collapsed && 'rail'],
          'data-fit-list': at.fit ? '' : undefined,
          // Its fit's to show and hide, through every swap and redraw
          // (@yaks/ui/navigate `OWNS`).
          'data-owns': at.fit ? 'hidden' : undefined,
          'aria-labelledby': at.heading ? at.id : undefined,
          'aria-label': at.heading ? undefined : at.label,
        },
        at.items.map(link),
        at.fit ? more() : null,
      )
      : h('p', { className: 'Sidebar_None' }, at.empty),
  )

/** How many of the person's Updates wait on them in each space, by slug. */
export type Counts = Map<string, number>

/** What `counts` say waits in the space `slug`, or across every space where
 * it names none; none while they are not known.
 *
 * ```ts
 * import { countOf } from '@yaks/dashboard/places'
 * import { equal } from '@yaks/testing'
 * let counts = new Map([['ada', 2], ['bo', 3]])
 * equal([countOf(counts, 'ada'), countOf(counts, 'cy'), countOf(counts)], [2, 0, 5])
 * equal(countOf(undefined, 'ada'), undefined)
 * ```
 */
export let countOf = (
  counts: Counts | undefined,
  slug?: string,
): number | undefined =>
  counts &&
  (slug
    ? counts.get(slug) ?? 0
    : [...counts.values()].reduce((n, c) => n + c, 0))
