/**
 * yaks.app's sidebar, its parts drawn from data: the space selector and the
 * sections it fills (@yaks/dashboard/places draws them). The page's frame
 * around them is the Worker's (workers/yak sidebar.ts). What the person's
 * spaces and apps say is drawn from their rows (./side-rows.ts) by {@link sideParts}, the same on the
 * server, for the page's first paint, and in the browser, as the rows change
 * (./side-browser.ts).
 *
 * @module
 */
import { createElement as h } from 'react'
import type { IconNode } from 'lucide'
// @ts-types="@yaks/ui/lucide"
import ExternalLink from 'lucide/dist/esm/icons/external-link.mjs'
// @ts-types="@yaks/ui/lucide"
import Inbox from 'lucide/dist/esm/icons/inbox.mjs'
// @ts-types="@yaks/ui/lucide"
import LayoutGrid from 'lucide/dist/esm/icons/layout-grid.mjs'
// @ts-types="@yaks/ui/lucide"
import Plus from 'lucide/dist/esm/icons/plus.mjs'
// Each part by its own module: the parts' index brings every part along.
import { Icon } from '@yaks/ui/Icon'
import { Identity } from '@yaks/ui/Identity'
import { Menu } from '@yaks/ui/Menu'
import { Select } from '@yaks/ui/Select'
import {
  appMarkImage,
  appWarmAt,
  chatPath,
  managePath,
  type MarkedApp,
  talkPath,
} from '@yaks/platform/routes'
import type { Picked } from './side-rows.ts'
import { spaceTile } from '@yaks/ui/space-pick'
import { aboutPath, switchPage } from './space-switch.ts'
import { appActions, appMenuId } from './app-actions.ts'
import { acrossBadge, countOf, type Counts, type Section } from './places.ts'
import type { Actions } from '@yaks/ux/context-menu'
import type { El } from '@yaks/ui/parts'

export { aboutPath }

let glyph = (of: IconNode) => h(Icon, { of })

let named = (s: Picked) => s.title || s.slug

// The space selector over `all`, holding `here`: each space opens at `to`,
// `more` follow the list (a new space, the space's site), and `about` leads the line under each space's name
// (the dashboard's side, and the Operator's chat app, which names each
// space's Operator: @yaks/operator/chat-page), and `ask` heads the list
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
): El => {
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
   * apps answer (empty on a host that keeps none), and the page's address,
   * which switching space keeps. */
  talk?: {
    space: string
    open: string
    app?: string
    all: boolean
    at: string
    here?: string
  }
  /** Whether the host keeps this one space and makes no other. */
  single?: boolean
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
export let sideMenu = (view: SideView, a: MarkedApp): {
  id: string
  entity: {
    eid: string
    title: string
    space: string
  }
  label: string
  actions: Actions
} | undefined =>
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
        ...view.single
          ? []
          : [{ href: managePath('space'), label: 'New space', icon: Plus }],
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
    apps: talk && !talk.at ? undefined : {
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
