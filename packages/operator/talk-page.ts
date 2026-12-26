// The Operator's pages in one frame: the side, the bar naming the page and
// whose Operator it is, the page's views, each shown in place
// (./talk-views.ts), and the pane beside them. A space installs from here to a
// home screen as an app of its own (`installing`).
import { createElement as h, Fragment, type ReactNode as Node } from 'react'
import { markup as renderToString } from '@yaks/html'
import { type Space } from '@yaks/platform/directory-types'
import { possessive } from '@yaks/text'
import {
  chatPath,
  dashboardPath,
  homePath,
  logoPath,
  MANAGE,
  managePath,
  manifestPath,
  type MarkedApp,
  OPERATOR_ICON,
  rooted,
  serves,
  single,
  talkPath,
} from '@yaks/platform/routes'
import {
  PLATFORM_BACKGROUND,
  PLATFORM_DARK_BACKGROUND,
} from '@yaks/serving/woven'
import {
  accountFrame,
  adminFrame,
  deskTemplate,
  frame,
  FRAMED,
  pageParts,
} from '@yaks/dashboard/frame'
import { type Listed, waitsOf } from './operator-lists.ts'
import { shell } from '@yaks/site/document'
import { type CanvasSlot, showing, SLOT } from './app-canvas-view.ts'
import { apex, type Host, spaceHost } from '@yaks/platform/host'
import { type Who } from '@yaks/platform/caller'
import { type Beside, talkSide } from './talk-side.ts'
import { type Staging } from '@yaks/web/stage'
import { PART, type TalkView, viewAttrs } from './talk-views.ts'
import { esc } from '@yaks/html/escape'
import { corner } from '@yaks/friends/sidecar-view'
import { countOf } from '@yaks/dashboard/places'
import { talkBeside } from './talk-beside.ts'
import { chatPreloads } from '@yaks/site/sheets'
import { FRAME } from '@yaks/ui/navigate'
import { Loading, Transcript } from '@yaks/ui/parts'
import { ALL } from '@yaks/dashboard/updates-across'
import { listsOf, ListsSlot } from './operator-lists-view.ts'
import {
  allUpdatesPage as allUpdatesColumn,
  type Page as UpdatesPage,
  updatesPage as updatesColumn,
} from '@yaks/dashboard/updates-page'
import { cards } from '@yaks/dashboard/update-cards'
import { spotOf } from '@yaks/dashboard/updates-view'
import { daySlot } from '@yaks/dashboard/updates-day'
import {
  dashboardOf,
  dashboardOpening,
  dashboardPanels,
  dashboardSearch,
  type DashboardView,
  dashboardView,
  DEFERRED as DASHBOARD_DEFERRED,
  VIEW_ATTR as DASHBOARD,
} from '@yaks/dashboard/dashboard-view'
import { type Bundle } from '@yaks/graph'

export let html = (node: Node): string =>
  renderToString(h(Fragment, null, node))

// The Operator page installs to a home screen as a web app (D-136811): each
// space's own manifest (`installing`), named for its Operator and opening its
// Dashboard, and the tags a phone reads beside it. The icon is the Operator's own
// tile, the connector's, which is opaque, so iOS paints no black behind it.
// Its scope is the whole origin, so signing in stays in the window.
let whoseOf = (space: Space) =>
  `${space.operator}, ${possessive(space.title || space.slug)} Operator`

let installable = (space: Space): string =>
  html([
    h('link', {
      rel: 'manifest',
      href: manifestPath(space.slug),
      crossorigin: 'use-credentials',
    }),
    h('link', {
      rel: 'apple-touch-icon',
      href: logoPath(space, 'icon') ?? OPERATOR_ICON,
    }),
    h('meta', { name: 'mobile-web-app-capable', content: 'yes' }),
    h('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' }),
    h('meta', {
      name: 'apple-mobile-web-app-status-bar-style',
      content: 'default',
    }),
    h('meta', { name: 'apple-mobile-web-app-title', content: space.operator }),
  ])

/** A space's Operator page as a web app: what a phone installs from, and the
 * space's brand a white-labelled shell wears (native/brand.ts): its name, its
 * Operator's, and its logo as the icon where it has one. */
export let installing = (space: Space, env: Host = {}): Response => {
  let at = homePath(env, space.slug)
  return Response.json({
    // What it was installed as before the chat moved under `/operator`, so
    // a home screen's app stays the same one.
    id: rooted(space.slug) ? at : chatPath(space.slug),
    name: whoseOf(space),
    short_name: space.operator,
    start_url: at,
    scope: '/',
    display: 'standalone',
    background_color: PLATFORM_BACKGROUND,
    theme_color: PLATFORM_BACKGROUND,
    color_scheme_dark: {
      background_color: PLATFORM_DARK_BACKGROUND,
      theme_color: PLATFORM_DARK_BACKGROUND,
    },
    icons: [
      space.logo
        ? { src: logoPath(space, 'icon'), type: 'image/png', sizes: '512x512' }
        : { src: OPERATOR_ICON, type: 'image/png', sizes: '512x512' },
    ],
  }, {
    headers: {
      'content-type': 'application/manifest+json',
      'cache-control': 'private, no-cache',
    },
  })
}

// A page of the chat app, in the frame (frame.ts): the side
// (./talk-side.ts), and beside it the bar naming the page and whose Operator
// it is, over `main`; at its right the frame's aside, holding what the
// conversation is doing now (`aside`, operator-aside.ts) over the lists that
// do not wait on the person (`column`, ./talk-beside.ts), where the page has
// them; and the app open beside them all. The side's Updates is the page's one bell: what
// waits on the person there and in their servers' lists, counted once.
/** What a page of the chat app draws (`talkPage`). */
export type TalkPage = {
  title: string
  // what the bar says under the title, where it is not whose Operator it is
  sub?: string
  status: number
  // the person's servers' lists, or null where they were not in when the
  // page was drawn, which the browser reads after (`besides`)
  listed: Listed[] | null
  current: string[]
  // this page's address, where the side's fold draws it again
  here: string
  snapshot?: boolean
  // a chat's address without the app open beside it, which its view stands
  // for (`viewOf`)
  chat?: string
  search?: Node
  tabs?: Node
  main: Node
  // where the skip link goes, and what it says
  skip: [string, string]
  script?: string
  // the app open beside it, and its canvas (@yaks/operator/app-canvas-view)
  app?: MarkedApp
  canvas?: Node
  canvasSlot?: CanvasSlot
  // what it is doing now at the top of the aside (operator-aside.ts), and
  // the summary the bar's button wears and describes
  aside?: Node
  activity?: Node
  mark?: Node
  asideDescription?: string
  // whether the lists that do not wait on the person stand beside it
  column?: boolean
  // on a page zoomed in on part of a conversation (a helper's), the way
  // back out, before its title in the bar, which then names it alone
  back?: Node
  // the title as the bar draws it, where it is more than its words
  heading?: Node
}

// A page of the chat app, in the frame (frame.ts): the side
// (./talk-side.ts), and beside it the bar naming the page and whose Operator
// it is, over `main`; at its right the frame's aside, holding what the
// conversation is doing now (`aside`, operator-aside.ts) over the lists that
// do not wait on the person (`column`, ./talk-beside.ts), where the page has
// them; and the app open beside them all. The side's Updates is the page's one bell: what
// waits on the person there and in their servers' lists, counted once.
//
// Each page is one of its page's views and holds the `others` too, hidden,
// each shown in place by a press on the side's link to it
// (@yaks/operator/talk-views): every page the space's Updates and every
// space's, beside what the caller adds. Each view's script is its own and
// stands in it; the aside is the conversation's, standing hidden where
// another view is open; and a helper's way back out stands only while its
// own view shows. The app open beside a chat is its view's, chosen in the
// browser (@yaks/operator/app-canvas-browser).
export let talkPage = (
  env: Host,
  space: Space,
  who: Who,
  beside: Beside,
  page: TalkPage,
  others: TalkPage[] = [],
  rest?: Staging,
): Response => {
  let { listed } = page
  // The rows of the person's servers' lists that wait on them, which the
  // side's Updates badge adds to their Updates (@yaks/dashboard/places `Across`).
  let plus = listed ? waitsOf(listed) : 0
  let views = [page, ...others]
  let held = (here: string) => views.some((v) => v.here == here)
  if (!held(talkPath('updates', space.slug))) {
    views.push(updatesBeside(env, space, who, beside, listed))
  }
  if (!single(env) && !held(allAt(space))) {
    views.push(allBeside(env, space, who, beside))
  }
  if (serves(env, 'dashboard') && !held(dashboardPath(space.slug))) {
    views.push(dashboardOn(dashboardAt(env, space, who), null))
  }
  let slot = views.find((v) => v.canvasSlot)?.canvasSlot
  // The column stands, hidden, around a slot for lists not in yet, and shows
  // once one of them has something in it.
  let asided = views.find((v) => v.column || v.aside)
  let lists = !asided?.column
    ? []
    : besides(space, who, listed, 'other', asided.here)
  let aside = asided && (asided.aside || asided.activity || lists.length)
    ? asided
    : undefined
  let shown = viewOf(space, page, page == aside)
  // A kept view owns its search and tabs together, even with an app open.
  let controls = (part: 'search' | 'tabs') =>
    views.flatMap((v) => {
      let here = v.chat ?? v.here
      return pageParts(v[part], {
        [PART]: here,
        'data-key': `${part}:${v.snapshot ? v.current[0] : here}`,
        hidden: v != page,
      })
    })
  let content = views.map((v) =>
    h(
      'section',
      {
        className: 'Talk_View',
        ...viewAttrs(
          v == page ? shown : viewOf(space, v, v == aside),
          v == page,
        ),
      },
      v.main,
      v.script
        ? h('div', { dangerouslySetInnerHTML: { __html: v.script } })
        : null,
    )
  )
  return shell(
    env,
    `${esc(page.title)} · ${esc(space.operator)}`,
    null,
    page.status,
    html(frame({
      corner: who.person && !who.visit && serves(env, 'friends')
        ? corner({
          person: who.person,
          apex: apex(env),
          fold: beside.panes?.sidecar,
          space,
        })
        : undefined,
      side: talkSide(env, space, who, beside, {
        plus,
        current: page.current,
        app: page.app?.slug,
        here: page.here,
      }),
      back: pageParts(page.back, { [PART]: page.here }),
      title: page.heading ?? page.title,
      sub: shown.sub,
      updates: { plus, count: countOf(beside.waiting) },
      search: controls('search'),
      tools: [page.app ? showing(page.app) : null, ...controls('tabs')],
      content: [
        conversationFrame([space, ...beside.spaces ?? []]),
        manageFrame(space),
        deskTemplate(accountFrame, { body: true }),
        beside.admin && deskTemplate(adminFrame, { body: true }),
        content,
      ],
      contentScroll: page.chat ? 'end' : undefined,
      aside: aside
        ? {
          label: 'conversation panel',
          mark: aside.mark,
          description: aside.asideDescription,
          content: [
            aside.aside,
            aside.activity,
            lists.length ? talkBeside(lists, !!listed) : null,
          ],
          shut: beside.panes?.shut,
          width: beside.panes?.width,
          back: page.here,
          hidden: aside != page,
        }
        : undefined,
      beside: [
        page.canvas,
        slot && h('template', { [SLOT]: JSON.stringify(slot) }),
      ],
      class: ['Talk', page.app && 'Talk-app', ...shown.marks]
        .filter(Boolean).join(' '),
      skip: page.skip,
    })),
    { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' },
    FRAMED,
    installable(space) + (page.chat ? chatPreloads(env) : ''),
    { later: rest, skin: beside.panes?.skin },
  )
}

// What a press on a link to a chat page draws at once, in the press's own
// frame, while its page comes (@yaks/ui/navigate `FRAME`): another of this
// space's (a helper's conversation, an app beside the chat), or another
// space's Operator from the side's space picker. A page the tab has not held
// waits on the Operator, often for a second or more.
let conversationFrame = (spaces: Pick<Space, 'slug'>[]) =>
  h(
    'template',
    {
      key: 'frame',
      [FRAME]: [
        ...new Set(spaces.map((s) => chatPath(s.slug, '').replace(/\/$/, ''))),
      ].join(' '),
    },
    h(
      'section',
      { className: 'Talk_View' },
      h(Loading, { state: 'conversation' }),
    ),
  )

// What a press on Manage draws at once while its page comes, as a press from
// one Manage page to another does (desk-pages.ts): the page the tab has not
// held waits on the server. Behind `conversationFrame`, whose chat paths lie
// under Manage's and which the first frame to match draws.
let manageFrame = (space: Space) =>
  deskTemplate({
    paths: [`${MANAGE}/${encodeURIComponent(space.slug)}`],
    eyebrow: space.title || space.slug,
    content: h(Loading, { state: 'manage' }),
  }, { body: true })

// Every space's Updates, opened from `space`.
export let allAt = (space: Space): string =>
  `${ALL}?in=${encodeURIComponent(space.slug)}`

// How `page` is shown as one of its page's views (@yaks/operator/talk-views):
// at its address, or a chat's without the app beside it, which is chosen
// apart (@yaks/operator/app-canvas-browser); the side's link it lights; and
// the frame marked where a helper is zoomed in on.
let viewOf = (space: Space, page: TalkPage, aside: boolean): TalkView => {
  let all = page.current.includes('all')
  return {
    here: page.chat ?? page.here,
    link: all
      ? allAt(space)
      : page.current.includes('updates')
      ? talkPath('updates', space.slug)
      : page.current.includes('dashboard')
      ? dashboardPath(space.slug)
      : chatPath(space.slug),
    title: page.title,
    sub: page.sub ?? whoseOf(space),
    page: `${page.title} · ${space.operator} · yaks.app`,
    skip: page.skip,
    aside,
    all,
    ...page.snapshot ? { snapshot: true } : {},
    marks: page.back ? ['Talk-zoomed'] : [],
  }
}

// What the page says where the lists that wait on the person could not be
// read after it was drawn.
// Count `n` more on the installed page's icon.
export let iconCount = (n: string): string => `
let offer = document.querySelector('[data-alerts-offer][data-badge]')
if (offer) navigator.setAppBadge?.(Number(offer.dataset.badge) + ${n})?.catch(() => {})
`

/** A conversation as its pages draw it, the chat app and the admin's: the
 * Builder object's drawing (`conversationOf`), or `empty` in its place. */
export let column = (html: string, empty: Node = null): Node =>
  h(Transcript.History, {
    mod: 'flow',
    className: 'Talk_Column',
    'data-conversation': '',
    'aria-live': 'polite',
    ...html ? { dangerouslySetInnerHTML: { __html: html } } : {},
  }, html ? undefined : empty)

// The person's lists that wait on them, or the others, on the page `here`:
// drawn where they are in, or a slot the browser fills once they are
// (@yaks/operator/operator-lists-browser).
export let besides = (
  space: Space,
  who: Who,
  listed: Listed[] | null,
  part: 'waits' | 'other',
  here: string,
): Node[] => {
  let action = `${managePath('operator', space.slug)}?asks=1`
  if (listed) return listsOf(listed, part == 'waits', action, here)
  let slot = { person: who.person ?? '', space: space.eid, action, back: here }
  return who.person ? [h(ListsSlot, { part, slot })] : []
}

// Who reads a space's Updates page, and what its cards are drawn with.
export let updatesFor = (env: Host, space: Space, who: Who): UpdatesPage => ({
  cards,
  apex: apex(env),
  person: who.person ?? '',
  space: spotOf(space),
  column: 'Talk_Column',
})

// The space's Updates as a view of a page opened at another of its views:
// their cards drawn in the browser from the tab's page graph, their lists
// put in their slot with the page's.
let updatesBeside = (
  env: Host,
  space: Space,
  who: Who,
  beside: Beside,
  listed: Listed[] | null,
): TalkPage => {
  let here = talkPath('updates', space.slug)
  return {
    title: 'Updates',
    status: 200,
    listed,
    current: ['updates'],
    here,
    skip: ['#content', 'Skip to content'],
    ...updatesColumn(updatesFor(env, space, who), {
      base: here,
      day: daySlot({
        person: who.person ?? '',
        space: space.eid,
        friends: ownSpace(space, who, beside),
      }),
      lists: besides(space, who, listed, 'waits', here),
    }),
  }
}

// Whether `space` is the person's own, which their Updates there say their
// friends on yaks.app now in: the one they own
// and open first, else the first they own.
export let ownSpace = (space: Space, who: Who, beside: Beside): boolean => {
  let owned = (beside.spaces ?? []).filter((s) => s.owner)
  return who.role == 'owner' &&
    (owned.find((s) => s.own) ?? owned[0])?.eid == space.eid
}

// Every space's Updates as a view of a page opened at another of its views:
// their cards drawn in the browser from the tab's page graph, for each space
// the side offers.
let allBeside = (
  env: Host,
  space: Space,
  who: Who,
  beside: Beside,
): TalkPage => {
  let here = allAt(space)
  return {
    title: 'All updates',
    status: 200,
    listed: null,
    current: ['all'],
    here,
    skip: ['#content', 'Skip to content'],
    ...allUpdatesColumn(updatesFor(env, space, who), {
      base: here,
      back: ALL,
      spaces: (beside.spaces ?? []).map((s) =>
        spotOf({ ...s, operator: s.operator ?? space.operator })
      ),
    }),
  }
}

export let dashboardAt = (
  env: Host,
  space: Space,
  who: Who,
): DashboardView => ({
  person: who.person ?? '',
  space: {
    eid: space.eid,
    slug: space.slug,
    title: space.title,
    operator: space.operator,
  },
  at: `https://${spaceHost(env, space.slug)}`,
  chat: chatPath(space.slug),
  updates: talkPath('updates', space.slug),
})

// When opened at its own address, the Dashboard draws its apps and ask box
// first. Beside another view, its frame stands until the browser shows it.
export let dashboardOn = (
  view: DashboardView,
  rows: Bundle[] | null,
  activity?: Node,
  offered?: Node,
  deferred = false,
): TalkPage => ({
  title: 'Dashboard',
  sub: new URL(view.at).host,
  status: 200,
  listed: null,
  current: ['dashboard'],
  here: dashboardPath(view.space.slug),
  search: dashboardSearch(),
  skip: ['#content', 'Skip to content'],
  main: h(
    'div',
    {
      id: 'dashboard',
      className: 'Dash',
      'data-view': 'dashboard',
      [DASHBOARD]: JSON.stringify(view),
      [DASHBOARD_DEFERRED]: deferred ? '' : undefined,
    },
    activity
      ? [
        ...dashboardPanels(
          view,
          dashboardOpening(view, rows ?? [], !rows),
          offered,
        ),
        activity,
      ]
      : dashboardView(view, dashboardOf(view, rows ?? [], !rows)),
  ),
})
