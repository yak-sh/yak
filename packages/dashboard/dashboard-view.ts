/**
 * A space's Dashboard (T-3702), the view at its own address, yaks.app/<space>:
 * its apps to open, most opened first; a box to ask its Operator for something
 * new, with what the space could use next to try in it; the person's invite
 * to give a friend, recent releases by agents, each opening its version’s
 * page, and Updates. It is drawn from rows (./dashboard.ts), by the
 * server for the first paint and by the browser as they move
 * (./dashboard-browser.ts).
 *
 * @module
 */
import { Search } from '@yaks/ui/Search'
import { createElement as h, type ReactNode as Kids } from 'react'
import { Badge } from '@yaks/ui/Badge'
import { Button } from '@yaks/ui/Button'
import { Composer } from '@yaks/ui/Composer'
import { Card } from '@yaks/ui/Card'
import { Form } from '@yaks/ui/Form'
import { Chip, Chips, Dot, type El, Pills, Rows } from '@yaks/ui/parts'
import { Time } from '@yaks/ui/Time'
import { MarkdownInline } from '@yaks/markdown'
import type { Bundle } from '@yaks/graph'
import {
  type Did,
  fixesOf,
  type Opens,
  releasesOf,
  type Suggestion,
  suggestionsOf,
  summary,
  worked,
} from './dashboard.ts'
import { INVITE_CODE, INVITE_PANE } from './site-nav.ts'
import { type ListedApp, listedOf } from './space-apps.ts'
import { spaceUpdates, type Update } from './offer-rows.ts'
import { updateAnchor } from './update-rows.ts'
import {
  appMarkImage,
  managePath,
  versionPath,
  windowPath,
} from '@yaks/platform/routes'

/** What the Dashboard says beside its rows: whose it is, its space, where
 * its apps answer (`at`), and its Operator's chat and Updates. */
export type DashboardView = {
  person: string
  space: { eid: string; slug: string; title: string; operator: string }
  at: string
  chat: string
  updates: string
}

/** The Dashboard's view element's attribute, holding its `DashboardView`. */
export let VIEW_ATTR = 'data-dashboard-view'

/** A complete Dashboard frame whose activity arrives through live reads. */
export let DEFERRED = 'data-dashboard-deferred'

/** What the Dashboard draws, read from its rows. */
export type Dashboard = {
  /** its rows are not in yet: it draws its frame, and says nothing is
   * there only once they are */
  pending?: boolean
  apps: ListedApp[]
  did: Did[]
  working?: string
  suggestions: Suggestion[]
  updates: Update[]
}

type Opening = Pick<Dashboard, 'pending' | 'apps' | 'suggestions'>

/** Most opened first, then by name. */
export let opened = (a: ListedApp, b: ListedApp): number =>
  (b.visits ?? 0) - (a.visits ?? 0) ||
  (a.title || a.slug).localeCompare(b.title || b.slug)

/** The Dashboard of `view`'s space as `rows` hold it, or `pending`, before
 * they are in. */
export let dashboardOpening = (
  view: DashboardView,
  rows: Bundle[],
  pending = false,
): Opening => ({
  pending,
  apps: listedOf(rows, view.space.eid).toSorted(opened),
  suggestions: suggestionsOf(rows, view.space.eid),
})

export let dashboardOf = (
  view: DashboardView,
  rows: Bundle[],
  pending = false,
): Dashboard => {
  let { eid, operator } = view.space
  let opening = dashboardOpening(view, rows, pending)
  let titles = new Map(opening.apps.map((a) => [a.eid, a.title || a.slug]))
  let now = fixesOf(rows, eid).find((f) => f.working && f.asked)
  return {
    ...opening,
    did: worked(operator, releasesOf(rows, eid), titles),
    working: now ? `“${now.asked}”` : undefined,
    updates: spaceUpdates(rows, eid),
  }
}

let opens = (a: ListedApp) =>
  a.installed
    ? 'From the gallery'
    : a.visits
    ? `${a.visits} ${a.visits == 1 ? 'open' : 'opens'}`
    : ''

// How many tiles a desktop's first screen holds: their icons load with the
// page.
let FIRST_SCREEN = 35

/** Where a tile opens in a home-screen yaks.app (./dashboard-browser.ts). */
export let INSTALLED = 'data-installed-href'

// An app's tile: its icon, or its colored initial until the icon comes, its
// name, and how often it was opened; a press opens it to use. A home-screen
// yaks.app opens it alone in its own window (`INSTALLED`), as its own
// address would open in a sheet over that window.
// `at` is the space's address, or '' on a page already there, whose tiles
// open in its own window.
let tile = (
  at: string,
  a: ListedApp,
  first: boolean,
  installed?: string | null,
): El => {
  let path = a.home ? '' : `${a.slug}/`
  let mark = appMarkImage(`${at}/${a.slug}`, a, first)
  return h(
    Card.Frame,
    {
      key: a.eid,
      mod: 'link',
      className: at ? 'Dash_App' : 'Dash_App Dash_App-window',
      'data-search-text': [a.title, a.slug].join(' '),
      href: `${at}/${path}`,
      target: '_self',
      [INSTALLED]: installed ?? undefined,
    },
    h(
      'span',
      { className: 'Dash_Icon', ...mark.backdrop },
      h('img', { ...mark.image, width: 56, height: 56, fetchPriority: 'low' }),
    ),
    h('span', { className: 'Dash_AppName' }, a.title || a.slug),
    h('span', { className: 'Dash_AppSub' }, opens(a)),
    a.repair
      ? h('span', { className: 'Dash_AppSub', role: 'status' }, a.repair)
      : null,
  )
}

/** The tiles of `apps`, for a space answering at `at`. */
export let appGrid = (
  at: string,
  apps: ListedApp[],
  installed?: (a: ListedApp) => string | null,
): El =>
  h(
    'div',
    { className: 'Dash_AppGrid' },
    apps.map((a, i) => tile(at, a, i < FIRST_SCREEN, installed?.(a))),
  )

/** Search the apps in this Dashboard, including those drawn after opening. */
export let dashboardSearch = (): El =>
  h(Search, { label: 'Search apps', controls: 'dashboard', items: '.Dash_App' })

let appsPart = (
  view: DashboardView,
  { apps, pending }: Opening,
): El =>
  h(
    'section',
    { className: 'Dash_Apps', 'aria-labelledby': 'dash-apps' },
    h(
      'div',
      { className: 'Dash_AppsHead' },
      h('h2', { id: 'dash-apps', className: 'Dash_Head' }, 'Open an app'),
      h(
        'a',
        { className: 'Dash_EditAll', href: view.chat },
        `${
          apps.length ? 'Change an app' : 'Make an app'
        } with ${view.space.operator}`,
      ),
    ),
    apps.length || pending
      ? appGrid(
        view.at,
        apps,
        (a) => windowPath(view.space.slug, a.home ? '' : `${a.slug}/`),
      )
      : h(
        'p',
        { className: 'Dash_None' },
        `No apps in ${view.space.title || view.space.slug} yet.`,
      ),
  )

// A suggestion: its short line, which a press turns into its longer request
// in the box (./dashboard-browser.ts), or without a script into the chat's
// box; and its dismissal.
let suggestion = (view: DashboardView, s: Suggestion) =>
  h(
    Chip,
    { mod: 'suggestion', className: 'Dash_Suggest', key: s.name },
    h('a', {
      href: `${view.chat}?${new URLSearchParams({ say: s.ask })}`,
      'data-ask': s.ask,
    }, s.says),
    h(Pills.Remove, {
      label: `Dismiss: ${s.says}`,
      'data-dismiss': s.name,
    }),
  )

// The box to ask the Operator for something new, and what to try: sending
// starts a conversation and opens it.
let askPart = (view: DashboardView, offered: Kids): El => {
  let { slug, operator } = view.space
  return h(
    Card,
    {
      as: 'section',
      className: 'Dash_Ask',
      'aria-labelledby': 'dash-ask',
      titleId: 'dash-ask',
      title: `Ask ${operator}`,
      actions: h(Card.Action, { href: view.chat }, 'Open the chat'),
    },
    h(
      Composer,
      {
        as: 'form',
        className: 'Dash_AskForm',
        method: 'post',
        'data-operator-start': '',
        action: managePath('operator', slug),
        enctype: 'multipart/form-data',
      },
      h(Composer.Field, {
        lines: true,
        name: 'say',
        required: true,
        className: 'Dash_AskBox',
        placeholder: `What should ${operator} do next?`,
        'aria-label': `Ask ${operator}`,
      }),
      h(Composer.Send, { type: 'submit' }, 'Send'),
    ),
    offered,
  )
}

// The person's invite, where they look every day: their QR code itself, which
// a friend scans, and the way to their link. Each friend who builds their
// first app gives them a free month of the Plus plan.
let invitePart = (): El => {
  let invite = { href: managePath('invite'), 'aria-controls': INVITE_PANE }
  return h(
    Card,
    {
      as: 'section',
      mod: 'accent',
      className: 'Dash_Invite',
      'aria-labelledby': 'dash-invite',
      titleId: 'dash-invite',
      title: 'Give a friend yaks.app',
      actions: h(Card.Action, invite, 'Invite a friend'),
    },
    h(
      'div',
      { className: 'Dash_InviteDetails' },
      h(
        'a',
        { className: 'Dash_InviteCode', ...invite },
        h('img', {
          className: 'Dash_InviteImage',
          src: INVITE_CODE,
          width: 128,
          height: 128,
          alt: 'Your invite code: a friend scans it to sign up for yaks.app',
        }),
      ),
      h(
        'p',
        { className: 'Dash_InviteNote' },
        'Each friend who signs up with your invite and builds their first app gives you a free month of the Plus plan.',
      ),
    ),
  )
}

// Each release opens its version’s page while the app is listed.
let opening = (
  view: DashboardView,
  slugs: Map<string, string>,
  o?: Opens,
) => {
  if (!o) return undefined
  let slug = slugs.get(o.app)
  return slug && versionPath(view.space.slug, slug, o.version)
}

let didLine = (d: Did, href?: string) => {
  let title = `${d.who} ${d.does} ${d.app}`
  return h(
    Rows.Item,
    { as: 'li' },
    h(
      Rows.Main,
      null,
      h(
        Rows.Name,
        null,
        href ? h(Rows.Open, { href }, title) : title,
      ),
    ),
    h(
      Rows.Status,
      null,
      d.times > 1
        ? h(Badge, {
          mod: 'quiet',
          'data-tip': `${d.times} times in a row`,
        }, `×${d.times}`)
        : null,
      h(Time, { at: d.at, short: true }),
    ),
  )
}

let workPart = (view: DashboardView, read: Dashboard): El => {
  let slugs = new Map(read.apps.map((a) => [a.eid, a.slug]))
  return h(
    Card,
    {
      as: 'section',
      className: 'Dash_Work',
      'aria-labelledby': 'dash-work',
      titleId: 'dash-work',
      title: 'Recent work',
    },
    read.working
      ? h(
        'p',
        { className: 'Dash_Now' },
        h('span', { className: 'Dash_Pip' }),
        `Working now: ${read.working}`,
      )
      : null,
    read.did.length || read.pending
      ? h(
        Rows,
        { as: 'ul' },
        read.did.map((d) => didLine(d, opening(view, slugs, d.opens))),
      )
      : h(
        'p',
        { className: 'Dash_None' },
        `No recent activity from ${view.space.operator} or other agents in ${
          view.space.title || view.space.slug
        }.`,
      ),
  )
}

// How many Updates the panel shows; the rest are a press away.
let SHOWN = 4

// An update's one action in place: the choice it recommends, taken as the
// Updates page takes it (@yaks/inbox actions); else a way to it there.
let act = (view: DashboardView, u: Update, href: string) => {
  let choice = u.recommended && u.choices?.find((c) => c.label == u.recommended)
  if (!choice) return h(Button, { mod: 'go', href }, 'Answer')
  return h(
    Form,
    {
      method: 'post',
      action: view.updates,
      'data-inbox-action': 'choose',
      'data-inbox-space': view.space.eid,
    },
    h(Form.Hidden, { name: 'choose', value: u.eid }),
    h(Form.Hidden, { name: 'id', value: crypto.randomUUID() }),
    h(
      Button,
      { mod: 'go', name: 'choice', value: choice.label },
      choice.label,
    ),
  )
}

let updateLine = (
  view: DashboardView,
  u: Update,
  titles: Map<string, string>,
) => {
  let app = u.about && titles.get(u.about)
  let href = `${view.updates}#${updateAnchor(u.eid)}`
  return h(
    Rows.Item,
    {
      as: 'li',
      key: u.eid,
      'data-inbox-card': u.eid,
      'data-inbox-waits': u.needs ? view.space.slug : undefined,
    },
    u.needs
      ? h(
        Rows.Mark,
        {
          as: 'span',
          role: 'img',
          'aria-label': 'Needs you',
          'data-tip': 'Needs you',
        },
        h(Dot, { mod: 'accent' }),
      )
      : null,
    h(
      Rows.Main,
      null,
      h(
        Rows.Name,
        null,
        h(
          Rows.Open,
          { href },
          h(MarkdownInline, {
            source: u.subject || summary(u.words, 90),
            flat: true,
          }),
        ),
      ),
      h(
        Rows.Meta,
        null,
        app ? [h('b', null, app), ' · '] : null,
        h(Time, { at: u.at }),
      ),
      h('output', { 'data-inbox-status': '', tabIndex: -1, hidden: true }),
    ),
    u.needs
      ? h(
        Rows.Actions,
        { mod: 'compact', 'data-inbox-pending': '' },
        act(view, u, href),
      )
      : null,
  )
}

let updatesPart = (view: DashboardView, read: Dashboard): El => {
  let needs = read.updates.filter((u) => u.needs).length
  let titles = new Map(read.apps.map((a) => [a.eid, a.title || a.slug]))
  return h(
    Card,
    {
      as: 'section',
      className: 'Dash_Updates',
      'aria-labelledby': 'dash-updates',
      titleId: 'dash-updates',
      title: needs
        ? ['Updates ', h(Badge, { key: 'count' }, needs)]
        : 'Updates',
      actions: h(Card.Action, { href: view.updates }, 'All updates'),
      'data-inbox-actions': '',
      'data-inbox-scope': view.person,
      'data-inbox-home': view.space.slug,
    },
    read.updates.length || read.pending
      ? h(
        Rows,
        { as: 'ul' },
        read.updates.slice(0, SHOWN).map((u) => updateLine(view, u, titles)),
      )
      : h('p', { className: 'Dash_None' }, 'Nothing new.'),
  )
}

/** The work and Updates the Dashboard can send after its opening panels. */
export let dashboardActivity = (
  view: DashboardView,
  read: Dashboard,
  workPending: boolean | undefined = read.pending,
  updatesPending: boolean | undefined = read.pending,
): El[] => [
  workPart(view, { ...read, pending: workPending }),
  updatesPart(view, { ...read, pending: updatesPending }),
]

/** The suggestion links that can arrive after the Ask form. */
export let dashboardSuggestions = (
  view: DashboardView,
  all: Suggestion[],
): Kids =>
  all.length
    ? h(
      Chips,
      { className: 'Dash_Suggests' },
      h('span', { className: 'Dash_SuggestLead' }, 'Try'),
      all.map((s) => suggestion(view, s)),
    )
    : null

/** The apps and ask box that can paint while the activity is still coming. */
export let dashboardPanels = (
  view: DashboardView,
  read: Opening,
  offered: Kids = dashboardSuggestions(view, read.suggestions),
): El[] => [
  appsPart(view, read),
  askPart(view, offered),
  invitePart(),
]

/** The Dashboard of `view`'s space, as `read` says it. */
export let dashboardView = (
  view: DashboardView,
  read: Dashboard,
  activity: Kids = dashboardActivity(view, read),
): Kids[] => [...dashboardPanels(view, read), activity]
