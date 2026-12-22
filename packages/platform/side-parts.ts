/**
 * yaks.app's sidebar, its parts drawn from data: a link, a section of them,
 * and the space selector. The page's frame around them is the Worker's
 * (workers/yak sidebar.ts). What the person's spaces and apps say is drawn
 * from their rows (./side-rows.ts) by {@link sideParts}, the same on the
 * server, for the page's first paint, and in the browser, as the rows change
 * (./side-browser.ts).
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import type { IconNode } from 'lucide'
// @ts-types="@yaks/ui/lucide"
// @ts-types="@yaks/ui/lucide"
import ArrowRight from 'lucide/dist/esm/icons/arrow-right.mjs'
// @ts-types="@yaks/ui/lucide"
import ExternalLink from 'lucide/dist/esm/icons/external-link.mjs'
// @ts-types="@yaks/ui/lucide"
import Ellipsis from 'lucide/dist/esm/icons/ellipsis.mjs'
// @ts-types="@yaks/ui/lucide"
import Inbox from 'lucide/dist/esm/icons/inbox.mjs'
// @ts-types="@yaks/ui/lucide"
import LayoutGrid from 'lucide/dist/esm/icons/layout-grid.mjs'
// @ts-types="@yaks/ui/lucide"
import Plus from 'lucide/dist/esm/icons/plus.mjs'
// Each part by its own module: the parts' index brings every part along.
import { Badge } from '@yaks/ui/Badge'
import { Form } from '@yaks/ui/Form'
import { Icon } from '@yaks/ui/Icon'
import { IconButton } from '@yaks/ui/IconButton'
import { Identity } from '@yaks/ui/Identity'
import { Menu } from '@yaks/ui/Menu'
import { Select } from '@yaks/ui/Select'
import { SideNav } from '@yaks/ui/SideNav'
import { HOLD, NAMES, READY, WARM } from '@yaks/ui/navigate'
import {
  appMarkImage,
  appWarmAt,
  chatPath,
  managePath,
  type MarkedApp,
  talkPath,
} from './routes.ts'
import type { Picked } from './side-rows.ts'
import { spaceTile } from './space-pick.ts'
import { aboutPath, switchPage } from './space-switch.ts'
import { menuOf } from '@yaks/ux/context-menu'
import { appActions, appMenuId } from './app-actions.ts'

export { aboutPath }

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
  image?: ReturnType<typeof appMarkImage>
  current?: boolean
  /** The row an Operator app link was drawn from, used to open its canvas. */
  app?: MarkedApp
  /** The id of the menu its right-click and long press open
   * (@yaks/ux/context-menu), drawn only when wanted (`sideMenu`). */
  menu?: string
  /** How many there are, a plain number. */
  count?: number
  /** What `count` counts, where the browser counts it again: worn at none
   * too, hidden (./side-browser.ts `tallied`). */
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
}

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
 * `slug`, or in all their spaces where it has none, as the tab's page graph
 * says them (./update-waiting.ts), where it has; and `plus`, the rows of
 * their servers' lists that wait on them, which the page adds where it reads
 * them (operator-page.ts `lateScript`). */
export type Across = { slug?: string; count?: number; plus?: number }

/** The one unread mark of the person's Updates (`Across`): hidden until the
 * page graph has said, and at none. The side's script counts it again each
 * time the page graph moves (./side-browser.ts `countAcross`). */
export let acrossBadge = (
  { slug = '', count, plus }: Across,
  cls?: string,
  mod?: 'corner',
) => {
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
  let node = h(
    SideNav.Link,
    {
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
      mod: at.current ? 'on' : within && 'within',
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
      {},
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
      { className: 'Sidebar_Form', method: 'post', action: at.href },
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

/** One section of links, under its heading where it has one. The side's
 * script finds it by its `id` (`data-side-part`). */
export let section = (at: Section, collapsed: boolean) =>
  h(
    'div',
    { className: 'Sidebar_Section', 'data-side-part': at.id },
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

let named = (s: Picked) => s.title || s.slug

/** How many of the person's Updates wait on them in each space, by slug,
 * once the page graph has said, or the server read them for the page: the
 * selector's badges. */
export type Counts = Map<string, number>

/** What `counts` say waits in the space `slug`, or across every space where
 * it names none; none while they are not known.
 *
 * ```ts
 * import { countOf } from '@yaks/platform/side-parts'
 * import { assertEquals } from '@std/assert'
 * let counts = new Map([['ada', 2], ['bo', 3]])
 * assertEquals([countOf(counts, 'ada'), countOf(counts, 'cy'), countOf(counts)], [2, 0, 5])
 * assertEquals(countOf(undefined, 'ada'), undefined)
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

// The space selector over `all`, holding `here`: each space opens at `to`,
// `more` follow the list (a new space, the space's site), and `about` leads the line under each space's name
// (the dashboard's side, and the Operator's chat app, which names each
// space's Operator: operator-page.ts `chatPage`), and `ask` heads the list
// (the connect dialog asks where a connection goes: desk-pages.ts `to`).
// `counted` badges each space in the list with how many of the person's
// Updates wait on them there (the Operator's), as `counts` says once it has.
// The selector itself carries no count: All Updates above it says the total.
export let choice = (
  here: Picked,
  all: Picked[],
  to: (s: Picked) => string,
  more: { href: string; label: string; icon: IconNode; target?: string }[] = [],
  about: (s: Picked) => string = () => '',
  ask = 'Which space do you want to work in?',
  counted = false,
  counts?: Counts,
) => {
  let box = (s: Picked, line = '', tile?: string) => {
    let said = [about(s), line].filter(Boolean).join(' · ')
    return [
      spaceTile(s, tile),
      h(
        Identity.Text,
        {},
        h(Identity.Name, {}, named(s)),
        said ? h(Identity.Note, {}, said) : null,
      ),
    ]
  }
  if (all.length < 2 && !more.length) {
    return (
      h(
        Identity,
        {
          role: 'group',
          'aria-label': named(here),
          'data-tip': named(here),
          tabIndex: 0,
        },
        box(here, '', 'small'),
      )
    )
  }
  return h(
    Menu.Fold,
    { 'data-menu': '' },
    h(
      Select.Button,
      {
        'data-tip': named(here),
        'aria-haspopup': 'listbox',
      },
      spaceTile(here, 'small'),
      h(Select.Value, {}, named(here)),
    ),
    h(
      Select.List,
      { 'aria-label': ask },
      h(Menu.Ask, { 'aria-hidden': 'true' }, ask),
      all.map((s) =>
        h(
          Select.Option,
          {
            href: to(s),
            // The space's on every page, though it leads to the page shown.
            'data-key': s.slug,
            'data-space-choice': s.slug,
            'aria-selected': String(s.slug == here.slug),
            'aria-current': s.slug == here.slug ? 'true' : undefined,
          },
          box(s, s.owner ? '' : 'You’re a member'),
          counted
            ? acrossBadge({ slug: s.slug, count: countOf(counts, s.slug) })
            : null,
        )
      ),
      more.map((at) =>
        h(
          Select.Option,
          { href: at.href, target: at.target, 'aria-selected': 'false' },
          h(
            Identity.Avatar,
            { mod: 'plain', 'aria-hidden': 'true' },
            glyph(at.icon),
          ),
          h(Identity.Text, {}, h(Identity.Name, {}, at.label)),
        )
      ),
    ),
  )
}

/** What a side drawn from rows says about the page it is on: whose it is,
 * which space it is in, and how its links lead. The page writes it on the
 * side (`data-side-view`) for its script to draw again from the rows. */
export type SideView = {
  person: string
  /** The space the side is in, as it is drawn where the person's spaces do
   * not say it. */
  here: Picked
  /** The space's eid, whose apps it lists, the conversation open, the app
   * beside it, whether every space's Updates is the page, where the space's
   * apps answer, and the page's address, which switching space keeps. */
  talk?: {
    space: string
    open: string
    app?: string
    all: boolean
    at: string
    here?: string
  }
  /** How many of the person's Updates waited on them in each space, by
   * slug, where the page read them to draw its badges: the side draws them
   * so until the page graph says them, rather than hiding them meanwhile. */
  counts?: Record<string, number>
}

/** How many of the side's apps it shows before its More, at most: their
 * icons load with the page. */
let SHOWN_FIRST = 12

/** The menu of the side's link to the app `a` (@yaks/ux/context-menu `WANTED`): drawn
 * when its right-click or long press first wants it (./side-browser.ts
 * `bindSide`), not with the side, which would carry one for every app.
 * None where the side has no apps. */
export let sideMenu = (view: SideView, a: MarkedApp) =>
  view.talk?.at
    ? {
      id: `side-${appMenuId(a.eid)}`,
      entity: { eid: a.eid, title: a.title || a.slug, space: view.here.slug },
      label: a.title || a.slug,
      actions: appActions(a.slug, {
        at: view.talk.at,
        manage: aboutPath(view.here.slug, a.slug, view.talk.open),
      }),
    }
    : undefined

/** What the side draws from the person's rows: their spaces in the
 * selector, Updates across them where they have several, and the apps of the
 * space it is in. `counts` are the selector's badges, once known. */
export type Parts = {
  picker: ReturnType<typeof choice>
  personal?: Section
  apps?: Section
}

/** The side's parts drawn from `spaces` and `apps`, as `view` leads them,
 * badged by `counts`, else by those the page was drawn with. */
export let sideParts = (
  view: SideView,
  spaces: Picked[],
  apps: MarkedApp[],
  counts: Counts | undefined = view.counts &&
    new Map(Object.entries(view.counts)),
): Parts => {
  let { talk } = view
  let here = spaces.find((s) => s.slug == view.here.slug) ?? view.here
  let all = spaces.some((s) => s.slug == here.slug) ? spaces : [here, ...spaces]
  let operator = here.operator ?? ''
  return {
    picker: choice(
      here,
      all,
      (s) => switchPage({ href: talk?.here ?? chatPath(here.slug) }, s),
      [
        { href: managePath('space'), label: 'New space', icon: Plus },
        ...talk?.at
          ? [{
            href: `${talk.at}/`,
            label: `Open ${new URL(talk.at).host}`,
            icon: ExternalLink,
            target: '_self',
          }]
          : [],
      ],
      (s) => s.operator ?? '',
      undefined,
      true,
      counts,
    ),
    personal: spaces.length > 1
      ? {
        id: 'side-personal',
        label: 'Across your spaces',
        items: [
          {
            href: `${talkPath('updates')}?in=${encodeURIComponent(here.slug)}`,
            current: talk?.all,
            icon: Inbox,
            label: 'All updates',
            names: 'All updates',
            across: { count: countOf(counts) },
          },
        ],
      }
      : undefined,
    apps: {
      id: 'side-apps',
      label: 'Edit apps',
      heading: true,
      fit: true,
      items: apps.map((a, i) => ({
        href: aboutPath(here.slug, a.slug, talk?.open),
        current: a.slug == talk?.app,
        app: a,
        warm: talk?.at ? appWarmAt(`${talk.at}/${a.slug}`) : undefined,
        icon: LayoutGrid,
        image: appMarkImage(`${talk?.at}/${a.slug}`, a, i < SHOWN_FIRST),
        label: a.title || a.slug,
        menu: sideMenu(view, a)?.id,
      })),
      empty: `None yet. Ask ${operator} to make one.`,
    },
  }
}
