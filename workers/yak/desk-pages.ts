import {
  Button,
  Card,
  contents,
  Field,
  Head,
  Icon,
  Loading,
  Shell,
  Stack,
  Toolbar,
} from '@yaks/ui/parts'
import type { SidecarFold } from '@yaks/ux/sidecar-fold'
// The dashboard's pages, apart from pages.ts so a page that only serves a
// space never compiles them. Its sidebar is the one every
// signed-in page has (@yaks/dashboard/side-tree).
import { SearchButton } from '@yaks/dashboard/site-header'
import { Sidebar } from '@yaks/dashboard/Sidebar'
import { sideTree } from '@yaks/dashboard/side-tree'
import { accountPage, accountTools } from '@yaks/identity/account-view'
import { startBuilding, usedApps } from '@yaks/identity/customer-view'
import {
  accountFrame,
  type DeskFrame,
  deskTemplate,
  frame,
  FRAMED,
  pageParts,
} from './frame.ts'
import { AGENT } from '../../plugins/yaks-app/docs.ts'
import { icons } from '@yaks/dashboard/icons'
import { createElement as h } from 'react'
import { NAMES } from '@yaks/ui/navigate'
import { LONGEST } from '@yaks/persona/name'
import {
  connectionsSearch,
  type ConnectionsView,
  connectionsView,
} from '@yaks/connections/connections-view'
import { pageOf } from '@yaks/connections/connections-page'
import { markup, raw } from '@yaks/html'
import { drawnRows } from '@yaks/dashboard/page-graph'
import { listedOf } from '@yaks/dashboard/space-apps'
import { agentsOf } from '@yaks/dashboard/agents'
import {
  agentsSearch,
  type AgentsView,
  agentsView,
} from '@yaks/connector/agents-view'
import {
  appsSearch,
  type AppsView,
  appsView,
} from '@yaks/dashboard/space-apps-view'
import { type FriendsView, friendsView } from '@yaks/friends/friends-view'
import {
  botTabs,
  visitsSearch,
  type VisitsView,
  visitsView,
} from '@yaks/visits/visits-view'
import { countsOf } from '@yaks/dashboard/visit-counts'
import { addressBox, fieldsOf, saving } from '@yaks/dashboard/page-parts'
import {
  heldRows,
  spacePageView,
  spaceSearch,
} from '@yaks/dashboard/space-pages-view'
import {
  peopleContent,
  peopleRows,
  peopleSearch,
  type PeopleView,
} from '@yaks/member/people-view'
import {
  accountView,
  chatPath,
  dashboardPath,
  MANAGE,
  managePath,
  type Setting,
  viewTitles as titles,
} from '@yaks/platform/routes'
import { apex, type Host, spaceHost, url } from '@yaks/platform/host'
import { type ProfileView, profileView } from '@yaks/identity/profile-view'
import {
  accountOf,
  chatLinksOf,
  ownPasskeysOf,
  type Shared,
  sharedOf,
  signedInOf,
} from '@yaks/dashboard/account-rows'
import {
  sharedSearch,
  type SharedView,
  sharedView,
} from '@yaks/member/shared-view'
import { appsOf, pickedOf } from '@yaks/dashboard/side-rows'
import { domainRenewals } from '@yaks/domains/pages'
import {
  donationFunds,
  paymentOf,
  type PaymentView,
  paymentView,
} from '@yaks/selling/payment-view'
import { brand, Yak } from '@yaks/site/mascot'

import {
  type DeskPage,
  home,
  type Kids,
  labeled,
  page,
  type Picked,
  said,
} from './pages.ts'

let picked = (at: DeskPage) =>
  at.spaces?.find((s) => s.slug == at.space) ??
    { slug: at.space, title: '', owner: !at.member, own: false }
let deskSide = (at: DeskPage, view: Setting, env: Host, readOnly: boolean) => {
  let here = managePath(view, at.space)
  return h(Sidebar, {
    brand: brand(url(env)),
    home: dashboardPath(at.space),
    label: 'Menu',
    fold: readOnly ? undefined : {
      collapsed: !!at.panes?.collapsed,
      back: here,
      action: managePath('profile'),
    },
    ...sideTree(env, {
      person: at.person,
      spaces: at.spaces,
      binned: at.binned,
      shops: at.shops,
      support: at.supportAvailable,
      ...at.side,
    }, {
      here: picked(at),
      space: at.side?.eid ?? at.spaceEid ?? '',
      at: here,
      setting: view,
    }),
  })
}
let named = (s: Pick<Picked, 'slug' | 'title'>) => s.title || s.slug

// Each page graph view keeps its sections in a stack through redraws.
let deskView = (name: string, view: object, at: DeskPage, content: Kids) =>
  h(
    Stack,
    { 'data-view': name, [`data-${name}-view`]: JSON.stringify(view) },
    content,
    drawing(at),
  )

// A dashboard page in the frame (frame.ts), as every one is drawn (`desk`,
// and the platform's admin directory, admin.ts `desk`): a sheet under the
// head that names it, the side beside it, and on a phone the frame's bar
// naming it too, whose Menu opens the side over the whole screen. A page of
// more than a few sections wears what is on it beside it, or at its top on a
// phone (@yaks/ui `Contents`): made from the page's own section headings, a
// card's title or a group's, but not those of the cards in a grid, which are
// the things a section lists. They are found in the page's markup as it is
// sent (pages.ts `documented`), so it arrives with them in place and its
// columns are laid out once.
let SECTIONS =
  '.Desk_Content :is(.Card_Title, .Group):not(:is(.Cards, .Modal) *)'

export let deskFrame = (
  at: {
    sidebar: Kids
    title: string
    sub: Kids
    search?: Kids
    actions?: Kids
    tabs?: Kids
    head: Kids
    content: Kids
    class?: string
    person?: string
    apex?: string
    sidecar?: SidecarFold
    /** The frames drawn immediately when opening one of their paths. */
    framed?: DeskFrame[]
    /** the space the page is of, by its eid and its address */
    space?: { eid: string; slug: string; title?: string }
  },
) =>
  frame({
    friends: at.person && at.apex
      ? { person: at.person, apex: at.apex }
      : undefined,
    sidecar: at.sidecar,
    blockers: at.person && at.space
      ? {
        space: at.space.eid,
        slug: at.space.slug,
        ...at.space.title ? { title: at.space.title } : {},
        person: at.person,
      }
      : undefined,
    side: at.sidebar,
    updates: at.person ? {} : undefined,
    title: at.title,
    sub: at.sub,
    search: at.search,
    tools: pageParts([at.tabs, at.actions]),
    headed: !at.tabs && !at.search,
    sheet: true,
    content: h(
      Stack,
      { className: 'Desk_Body', 'data-contents-root': '' },
      at.framed?.map((f) => deskTemplate(f, { class: at.class })),
      at.tabs || at.search ? null : at.head,
      contents({ class: 'Desk_Contents', from: SECTIONS }),
      h(Shell.Content, {
        as: Stack,
        className: ['Desk_Content', at.class].filter(Boolean).join(' '),
        'data-save-person': at.person,
      }, at.content),
    ),
  })

// Shared with you (Your account), drawn from the person's rows as the
// browser draws it again (@yaks/member/shared-view), which the page carries
// for its first paint (`data-view`).
let sharedPage = (at: DeskPage, env: Host) => {
  let view: SharedView = { person: at.person ?? '', apex: apex(env) }
  return deskView(
    'shared',
    view,
    at,
    sharedView(view, sharedOf(at.drawn ?? [])),
  )
}

// Apps, drawn from the space's rows as the browser draws it again
// (@yaks/dashboard/space-apps-view), which the page carries for its first
// paint (`data-view`).
export let library = (at: DeskPage, env: Host) => {
  let view: AppsView = {
    person: at.person ?? '',
    space: { eid: at.spaceEid ?? '', slug: at.space },
    host: spaceHost(env, at.space),
    agent: url(env, AGENT.path),
    sift: at.sift ?? { q: '', sort: '' },
    canManage: !at.member,
    undoTrash: at.undoTrash,
  }
  let rows = at.drawn ?? []
  return {
    search: appsSearch(view.sift),
    body: deskView(
      'apps',
      view,
      at,
      appsView(view, {
        apps: listedOf(rows, view.space.eid),
        agents: agentsOf(rows)?.length,
      }),
    ),
  }
}

// Agents (Your account) and a space's New app, drawn from the agents the
// person connected as the browser draws them again
// (@yaks/connector/agents-view), which the page carries for its first paint
// (`data-view`).
let agentsPage = (at: DeskPage, env: Host, page: 'agents' | 'new') => {
  let view: AgentsView = {
    person: at.person ?? '',
    page,
    env: { APEX: apex(env) },
    agent: url(env, AGENT.path),
    ...page == 'new' ? { space: at.space } : {},
  }
  return deskView(
    'agents',
    view,
    at,
    agentsView(view, agentsOf(at.drawn ?? [])),
  )
}

// Profile (Your account), drawn from the person's rows as the browser draws
// it again (@yaks/identity/profile-view), which the page carries for its
// first paint (`data-view`).
let profile = (
  at: DeskPage,
  env: Host,
  spaceless?: { phone?: string },
) => {
  let view: ProfileView = {
    person: at.person ?? '',
    apex: apex(env),
    session: at.session,
    ...spaceless ? { spaceless: true, phone: spaceless.phone } : {},
  }
  let rows = at.drawn ?? []
  return deskView(
    'profile',
    view,
    at,
    profileView(
      view,
      accountOf(rows) ?? { name: '', email: '', hidden: false },
      pickedOf(rows),
      signedInOf(rows),
      chatLinksOf(rows),
      ownPasskeysOf(rows),
    ),
  )
}

// The account page of a person with no space (D-523, manage.ts `spaceless`):
// their profile and the apps they use, out of the frame, which holds spaces.
export let customerPage = (
  at: Pick<
    DeskPage,
    'person' | 'session' | 'drawn' | 'panes' | 'say' | 'no'
  >,
  has: { apps: Shared[]; phone?: string },
  env: Host = {},
) =>
  page(
    env,
    {
      title: titles.account,
      lead: 'Your name, your sign-in and the apps you use.',
      status: at.no ? 400 : 200,
      headers: {
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex',
      },
      skin: at.panes?.skin,
      layout: 'Account',
    },
    h(
      Stack,
      { 'data-save-person': at.person },
      said(at.say, at.no),
      usedApps(has.apps, apex(env)),
      startBuilding(),
      profile({ ...at, space: '', apps: [] }, env, { phone: has.phone }),
      accountTools(env),
      home(env),
    ),
  )

// The rows the page was drawn from, carried for its first paint
// (@yaks/dashboard/page-graph `drawnRows`).
let drawing = (at: DeskPage) =>
  at.drawn && at.person
    ? h('script', {
      type: 'application/json',
      'data-page-graph': '',
      dangerouslySetInnerHTML: { __html: drawnRows(at.person, at.drawn) },
    })
    : null

// A space's Connections, drawn from its `connectionsPage` row as the browser
// draws it again (@yaks/connections/connections-view), which the page carries
// for its first paint (`data-view`).
let connectionsPage = (at: DeskPage, env: Host, inspection?: string) => {
  let rows = at.drawn ?? []
  let row = rows.find((r) => r.connectionsPage)?.connectionsPage as
    | { space: string; ask: string }
    | undefined
  let c = pageOf(rows)
  if (!row || !c) return null
  let view: ConnectionsView = {
    person: at.person ?? '',
    space: { eid: row.space, slug: at.space, title: picked(at).title },
    env: { APEX: apex(env) },
    spaces: at.spaces ?? [],
    ask: row.ask,
    inspection,
  }
  let content = connectionsView(view, c)
  return {
    search: connectionsSearch(view, c),
    body: inspection ? content : deskView('connections', view, at, content),
  }
}

// Friends (Your account): what the person sets about friends, drawn from
// their account row as the browser draws it again
// (@yaks/platform/friends-view), which the page carries for its first paint
// (`data-view`). Friends themselves are over every page (frame.ts).
let friendsPage = (at: DeskPage) => {
  let view: FriendsView = { person: at.person ?? '' }
  return deskView(
    'friends',
    view,
    at,
    friendsView(view, { hidden: !!at.presenceHidden }),
  )
}

// Visits (a space's), drawn from its apps and their views as the browser
// draws it again (@yaks/visits/visits-view), which the page carries for its
// first paint (`data-view`).
let visitsPage = (at: DeskPage, site: string) => {
  let view: VisitsView = {
    person: at.person ?? '',
    space: at.spaceEid ?? '',
    site,
    bots: !!at.bots,
  }
  let rows = at.drawn ?? []
  let { hideTabs, reports } = visitsView(
    view,
    appsOf(rows, view.space),
    countsOf(rows, view.space, view.bots),
  )
  return {
    search: visitsSearch(hideTabs),
    tabs: botTabs(!!view.bots, 'page', hideTabs),
    body: deskView('visits', view, at, reports),
  }
}

// A new space (from the selector's + New space): its name, its address and
// its Operator's name, space_new as the assistant asks it.
let newSpace = (at: DeskPage, env: Host) =>
  saving(
    managePath('space'),
    h(
      Card,
      {
        title: 'New space',
        subtitle: 'A space has its own address, apps, people and plan.',
      },
      fieldsOf(
        labeled(
          'space-title',
          'Name',
          h(Field, {
            id: 'space-title',
            name: 'title',
            maxlength: 60,
            placeholder: 'Book club',
            value: at.made?.title ?? '',
          }),
        ),
        labeled(
          'space-slug',
          'Address',
          addressBox('space-slug', 'slug', at.made?.slug ?? '', apex(env), {
            required: true,
          }),
        ),
        labeled(
          'space-operator',
          "Operator's name",
          h(Field, {
            id: 'space-operator',
            name: 'operator',
            maxlength: LONGEST,
            placeholder: 'Picked for you',
            value: at.made?.operator ?? '',
          }),
        ),
      ),
    ),
    'Create space',
  )

// A space's Settings, Domains and Trash, drawn from its rows as the browser
// draws them again (@yaks/dashboard/space-pages-view), which the page carries
// for its first paint (`data-view`).
let spacePage = (at: DeskPage) => {
  let view = at.spaceView!
  let rows = heldRows(view, at.held ?? { settings: [], apps: [] })
  return h(
    Stack,
    { 'data-view': 'space-page', 'data-space-view': JSON.stringify(view) },
    rows ? spacePageView(view, rows) : null,
    drawing(at),
  )
}

// Selling and Billing, drawn from the space's rows as the browser draws them
// again (@yaks/selling/payment-view), which the page carries for its first
// paint (`data-view`).
let payment = (at: DeskPage, env: Host, view: 'selling' | 'billing') => {
  let rows = at.drawn ?? []
  let shown: PaymentView = {
    person: at.person ?? '',
    view,
    space: { eid: at.spaceEid ?? '', slug: at.space, title: named(picked(at)) },
    apex: apex(env),
    loading: markup(h(Yak, { pose: 'calculating' })),
  }
  let drawn = paymentOf(rows)
  return deskView(
    'payment',
    shown,
    at,
    drawn ? paymentView(shown, drawn) : null,
  )
}

// Who is in the space and its apps, drawn from the owner's rows as the
// browser draws it again (@yaks/member/people-view), which the page carries
// for its first paint (`data-view`).
let peoplePage = (at: DeskPage) => {
  if (!at.person || !at.spaceEid || !at.drawn) return null
  let view: PeopleView = {
    person: at.person,
    space: { eid: at.spaceEid, slug: at.space, title: named(picked(at)) },
    invite: at.peopleInvite,
    ...at.peopleAsk ? { ask: at.peopleAsk } : {},
  }
  let rows = at.drawn
  return deskView(
    'people',
    view,
    at,
    peopleContent(
      view,
      peopleRows(view, {
        holders: rows,
        admitted: rows,
        apps: rows,
        spaces: rows,
        friends: rows,
      }),
    ),
  )
}

// The dashboard's page for one space, at the apex (apps.ts `manage`). What
// it aims at the space itself (an app, the drop zone) it names by the space's
// own address.
export let desk = (
  at: DeskPage,
  env: Host = {},
  inspection?: { path: string; name: string },
) => {
  let view = at.view ?? 'apps'
  let site = `https://${spaceHost(env, at.space)}`
  // The line over the title names whose the page is: the person's own, or
  // the space it changes.
  let space = accountView(view) ? null : picked(at)
  let whose = space
    ? named(space)
    : view == 'account'
    ? at.side?.name || 'yaks.app'
    : 'Your account'
  // One of the person's own pages leads back to their account.
  let over: Kids = space || view == 'account' ? whose : h(
    'a',
    { href: managePath('account'), [NAMES]: titles.account },
    whose,
  )
  // A press on one of the side's space's pages names that space over its
  // title, from the person's own pages too, and one on their own pages names
  // those.
  let framed: DeskFrame[] = [
    {
      paths: [`${MANAGE}/${encodeURIComponent(at.space)}`],
      eyebrow: named(picked(at)),
    },
    accountFrame,
  ]
  // The space pickers open this page in another owned space
  // (@yaks/dashboard/space-switch `switchPage`). Show loading immediately,
  // without showing the old space's rows under the new URL.
  let other = space && !inspection ? view == 'new' ? 'apps' : view : null
  if (other) {
    let paths = (at.spaces ?? [])
      .filter((s) => s.owner && s.slug != at.space)
      .map((s) => managePath(other, s.slug))
    let title = titles[other]
    if (paths.length) {
      framed.push({
        paths,
        title,
        content: h(
          Loading,
          { state: other },
          `Loading ${title.toLowerCase()}…`,
        ),
      })
    }
  }
  let notice = inspection
    ? h(Head.Sub, null, `Read-only view as ${inspection.name}.`)
    : null
  let visits = view == 'visits' ? visitsPage(at, site) : null
  let search: Kids = visits?.search
  let body: Kids = visits?.body ?? null
  if (view == 'account') body = accountPage(env)
  if (view == 'profile') body = profile(at, env)
  if (view == 'friends') body = friendsPage(at)
  if (view == 'shared') {
    search = sharedSearch()
    body = sharedPage(at, env)
  }
  if (view == 'space') body = newSpace(at, env)
  if (view == 'apps') {
    let apps = library(at, env)
    search = apps.search
    body = apps.body
  }
  if (view == 'agents' || view == 'new') {
    if (view == 'agents') search = agentsSearch()
    body = agentsPage(at, env, view)
  }
  if (view == 'selling') {
    body = [
      payment(at, env, 'selling'),
      at.donation ? donationFunds(at.donation) : null,
    ]
  }
  if (view == 'settings' || view == 'domains' || view == 'trash') {
    search = spaceSearch(view)
    body = spacePage(at)
  }
  if (view == 'billing') {
    body = [
      at.member ? null : payment(at, env, 'billing'),
      at.support,
      at.member ? null : domainRenewals(
        managePath('domains', at.space),
        at.renewals ?? [],
      ),
    ]
  }
  let connections = view == 'connections'
    ? connectionsPage(at, env, inspection?.path)
    : null
  if (connections) {
    search = connections.search
    body = connections.body
  }
  if (view == 'people') {
    search = peopleSearch()
    body = peoplePage(at)
  }
  // The Operator's page is drawn by operator-page.ts, as markup.
  if (view == 'operator') body = at.operator ? raw(at.operator) : null
  return page(
    env,
    {
      title: `${titles[view]} · ${whose}`,
      status: at.status ?? (at.no ? 400 : 200),
      headers: {
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex',
        ...inspection && {
          'content-security-policy':
            "form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
          'referrer-policy': 'no-referrer',
        },
      },
      layout: FRAMED,
      skin: at.panes?.skin,
    },
    deskFrame({
      sidebar: deskSide(at, view, env, !!inspection),
      person: at.person,
      apex: apex(env),
      sidecar: at.panes?.sidecar,
      space: at.spaceEid
        ? {
          eid: at.spaceEid,
          slug: at.space,
          ...space ? { title: named(space) } : {},
        }
        : undefined,
      title: titles[view],
      sub: over,
      search,
      actions: view == 'apps'
        ? h(
          Button,
          {
            mod: 'go',
            href: managePath('new', at.space),
            'aria-label': 'New app',
            'data-tip': 'New app',
          },
          h(Icon, { of: icons.plus }),
          h(Toolbar.Label, null, 'New app'),
        )
        : undefined,
      tabs: visits?.tabs,
      // A press on another of the space's pages draws its heading at once,
      // and the page under it as it comes.
      framed,
      head: h(
        Head.Page,
        {
          className: 'Desk_Head',
          eyebrow: over,
          title: titles[view],
          actions: [
            h(SearchButton, { key: 'search' }),
            view == 'operator' && h(
              Button,
              { key: 'chat', mod: 'go', href: chatPath(at.space) },
              h(Icon, { of: icons['message-circle'] }),
              'Open chat',
            ),
          ],
        },
      ),
      content: [
        notice,
        visits ? h(Head.Period, {}, `Last ${at.viewDays ?? 30} days`) : null,
        said(at.say, at.no),
        body,
      ],
    }),
  )
}
