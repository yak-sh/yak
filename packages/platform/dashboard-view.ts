/**
 * A space's Dashboard (T-3702), the view at its own address, yaks.app/<space>:
 * its apps to open, most opened first; a box to ask its Operator for something
 * new, with what the space could use next to try in it; the person's invite
 * to give a friend; what its agents did
 * lately, each line opening what it made (a fix its conversation, a release its
 * version's page, ./version-view.ts); and its Updates. It is drawn from rows (./dashboard.ts), by the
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
import { Chip, Chips, Pills } from '@yaks/ui/parts'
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
  workingOf,
} from './dashboard.ts'
import { INVITE_CODE } from './site-nav.ts'
import { INVITE_PANE } from './invite-view.ts'
import { type Broken, listedOf } from './space-apps.ts'
import { type Update, updatesIn } from './update-rows.ts'
import {
  appMarkImage,
  chatPath,
  managePath,
  versionPath,
  windowPath,
} from './routes.ts'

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
  apps: Broken[]
  did: Did[]
  working?: string
  suggestions: Suggestion[]
  updates: Update[]
}

type Opening = Pick<Dashboard, 'pending' | 'apps' | 'suggestions'>

// Most opened first, then by name.
let opened = (a: Broken, b: Broken) =>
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
  let fixes = fixesOf(rows, eid)
  let now = workingOf(fixes)
  return {
    ...opening,
    did: worked(operator, releasesOf(rows, eid), fixes, titles),
    working: now?.app
      ? `fixing a break in ${titles.get(now.app) ?? 'an app'}`
      : now?.asked
      ? `“${now.asked}”`
      : undefined,
    updates: updatesIn(rows, eid),
  }
}

let head = (id: string, title: Kids, ...end: Kids[]) =>
  h(
    'div',
    { className: 'Dash_PanelHead' },
    h('h2', { id, className: 'Dash_Head' }, title),
    ...end,
  )

let opens = (a: Broken) =>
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
let tile = (view: DashboardView, a: Broken, first: boolean) => {
  let path = a.home ? '' : `${a.slug}/`
  let mark = appMarkImage(`${view.at}/${a.slug}`, a, first)
  return h(
    Card.Frame,
    {
      key: a.eid,
      mod: 'link',
      className: 'Dash_App',
      'data-search-text': [a.title, a.slug].join(' '),
      href: `${view.at}/${path}`,
      target: '_self',
      [INSTALLED]: windowPath(view.space.slug, path) ?? undefined,
    },
    h(
      'span',
      { className: 'Dash_Icon', ...mark.backdrop },
      h('img', { ...mark.image, width: 56, height: 56, fetchPriority: 'low' }),
    ),
    h('span', { className: 'Dash_AppName' }, a.title || a.slug),
    h('span', { className: 'Dash_AppSub' }, opens(a)),
  )
}

let appsPart = (view: DashboardView, { apps, pending }: Opening) =>
  h(
    'section',
    { className: 'Dash_Apps', 'aria-labelledby': 'dash-apps' },
    apps.length
      ? h(Search, { label: 'Search apps', items: '.Dash_App' })
      : null,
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
      ? h(
        'div',
        { className: 'Dash_AppGrid' },
        apps.map((a, i) => tile(view, a, i < FIRST_SCREEN)),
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
let askPart = (view: DashboardView, offered: Kids) => {
  let { slug, operator } = view.space
  return h(
    Card,
    {
      as: 'section',
      className: 'Dash_Panel Dash_Ask',
      'aria-labelledby': 'dash-ask',
    },
    head(
      'dash-ask',
      `Ask ${operator}`,
      h('a', { href: view.chat }, 'Open the chat'),
    ),
    h(
      Composer,
      {
        as: 'form',
        className: 'Dash_AskForm',
        method: 'post',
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
let invitePart = () =>
  h(
    Card,
    {
      as: 'section',
      mod: 'accent',
      className: 'Dash_Panel Dash_Invite',
      'aria-labelledby': 'dash-invite',
    },
    h(
      'a',
      {
        className: 'Dash_InviteCode',
        href: managePath('invite'),
        'aria-controls': INVITE_PANE,
      },
      h('img', {
        src: INVITE_CODE,
        width: 128,
        height: 128,
        alt: 'Your invite code: a friend scans it to sign up for yaks.app',
      }),
    ),
    h(
      'div',
      { className: 'Dash_InviteWords' },
      h(
        'h2',
        { id: 'dash-invite', className: 'Dash_Head' },
        'Give a friend yaks.app',
      ),
      h(
        'p',
        { className: 'Dash_InviteNote' },
        'Each friend who signs up with your invite and builds their first app gives you a free month of the Plus plan.',
      ),
    ),
    h(Button, {
      href: managePath('invite'),
      'aria-controls': INVITE_PANE,
    }, 'Invite a friend'),
  )

// Where a line of Recent work leads: a fix to the conversation it was worked
// in, a release to its version's page; none for an app no longer listed.
let opening = (
  view: DashboardView,
  slugs: Map<string, string>,
  o?: Opens,
) => {
  if (!o) return undefined
  if ('request' in o) return chatPath(view.space.slug, o.request)
  let slug = slugs.get(o.app)
  return slug && versionPath(view.space.slug, slug, o.version)
}

let didLine = (d: Did, href?: string) =>
  h(
    'li',
    { className: 'Dash_Did' },
    h(
      href ? 'a' : 'span',
      { className: 'Dash_DidTitle', href },
      `${d.who} ${d.does} ${d.app}`,
      d.times > 1
        ? [
          ' ',
          h(Badge, {
            mod: 'quiet',
            'data-tip': `${d.times} times in a row`,
          }, `×${d.times}`),
        ]
        : null,
    ),
    d.said
      ? h(
        'span',
        { className: 'Dash_DidMeta' },
        h(MarkdownInline, { source: d.said, flat: true }),
      )
      : null,
    h(Time, { at: d.at, className: 'Dash_When' }),
  )

let workPart = (view: DashboardView, read: Dashboard) => {
  let slugs = new Map(read.apps.map((a) => [a.eid, a.slug]))
  return h(
    Card,
    {
      as: 'section',
      className: 'Dash_Panel Dash_Work',
      'aria-labelledby': 'dash-work',
    },
    head('dash-work', 'Recent work'),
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
        'ul',
        { className: 'Dash_List' },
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
let act = (view: DashboardView, u: Update) => {
  if (!u.needs) return null
  let choice = u.recommended && u.choices?.find((c) => c.label == u.recommended)
  if (!choice) {
    return h(
      Button,
      { mod: 'go', href: `${view.updates}#u-${u.eid}` },
      'Answer',
    )
  }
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
  return h(
    'li',
    {
      className: 'Dash_Update',
      'data-inbox-card': u.eid,
      'data-inbox-waits': u.needs ? view.space.slug : undefined,
    },
    u.needs ? h('span', { className: 'Dash_Needs', title: 'Needs you' }) : null,
    h(
      'span',
      { className: 'Dash_UpdateText' },
      h(
        'a',
        { className: 'Dash_UpdateTitle', href: `${view.updates}#u-${u.eid}` },
        h(MarkdownInline, {
          source: u.subject || summary(u.words, 90),
          flat: true,
        }),
      ),
      h(
        'span',
        { className: 'Dash_DidMeta' },
        app ? [h('b', null, app), ' · '] : null,
        h(Time, { at: u.at }),
      ),
    ),
    h(
      'span',
      { className: 'Dash_UpdateActs', 'data-inbox-pending': '' },
      act(view, u),
    ),
    h('output', { 'data-inbox-status': '', hidden: true }),
  )
}

let updatesPart = (view: DashboardView, read: Dashboard) => {
  let needs = read.updates.filter((u) => u.needs).length
  let titles = new Map(read.apps.map((a) => [a.eid, a.title || a.slug]))
  return h(
    Card,
    {
      as: 'section',
      className: 'Dash_Panel Dash_Updates',
      'aria-labelledby': 'dash-updates',
      'data-inbox-actions': '',
      'data-inbox-scope': view.person,
      'data-inbox-home': view.space.slug,
    },
    head(
      'dash-updates',
      ['Updates', needs ? [' ', h(Badge, null, needs)] : null],
      h('a', { href: view.updates }, 'All updates'),
    ),
    read.updates.length || read.pending
      ? h(
        'ul',
        { className: 'Dash_List' },
        read.updates.slice(0, SHOWN).map((u) => updateLine(view, u, titles)),
      )
      : h('p', { className: 'Dash_None' }, 'Nothing new.'),
  )
}

/** The work and Updates the Dashboard can send after its opening panels. */
export let dashboardActivity = (
  view: DashboardView,
  read: Dashboard,
  workPending = read.pending,
  updatesPending = read.pending,
) => [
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
  offered = dashboardSuggestions(view, read.suggestions),
) => [
  appsPart(view, read),
  askPart(view, offered),
  invitePart(),
]

/** The Dashboard of `view`'s space, as `read` says it. */
export let dashboardView = (
  view: DashboardView,
  read: Dashboard,
  activity: Kids = dashboardActivity(view, read),
) => [...dashboardPanels(view, read), activity]
