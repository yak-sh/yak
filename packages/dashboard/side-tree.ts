/**
 * What yaks.app's one sidebar holds, on every signed-in page: the person's
 * Updates across spaces, the space they are in with its everyday pages,
 * Manage over its settings (T-7733), its apps to edit, and their account at
 * the foot. The Worker draws the frame around it (workers/yak sidebar.ts).
 *
 * @module
 */
import { type Host, spaceHost, url } from '@yaks/platform/host'
import { icons } from './icons.ts'
import {
  accountView,
  ADMIN,
  chatPath,
  dashboardPath,
  managePath,
  type ManageView,
  serves,
  type Setting,
  single,
  talkPath,
  viewTitles,
} from '@yaks/platform/routes'
import { countOf, type Counts, type Item, type Section } from './places.ts'
import { sideParts, type SideView } from './side-parts.ts'
import type { MarkedApp } from '@yaks/platform/routes'
import type { Bundle } from '@yaks/graph'
import { accountOf } from './account-rows.ts'
import { appsOf, type Picked, pickedOf } from './side-rows.ts'
import { waitingCounts } from './update-waiting.ts'

let glyphs = {
  apps: icons['layout-grid'],
  people: icons.users,
  visits: icons['chart-no-axes-column-increasing'],
  connections: icons.plug,
  operator: icons.bot,
  settings: icons['settings-2'],
  domains: icons.globe,
  selling: icons['credit-card'],
  billing: icons.receipt,
  trash: icons['trash-2'],
}

/** A page Manage lists. */
export type Managing = keyof typeof glyphs

/** The pages Manage lists for someone in a space: every one for its owner,
 * and for a member its Operator's settings, and Billing where a support
 * contract gives them someone to write to.
 *
 * ```ts
 * import { managing } from '@yaks/dashboard/side-tree'
 * import { assertEquals } from '@std/assert'
 * assertEquals(managing({ owner: false }), ['operator'])
 * assertEquals(managing({ owner: false, support: true }), ['operator', 'billing'])
 * assertEquals(managing({ owner: true }).includes('selling'), false)
 * assertEquals(managing({ owner: true, shops: true }).length, 10)
 * ```
 */
export let managing = (
  { owner, shops, support }: {
    owner: boolean
    shops?: boolean
    support?: boolean
  },
): Managing[] =>
  owner
    ? (Object.keys(glyphs) as Managing[]).filter((k) => k != 'selling' || shops)
    : support
    ? ['operator', 'billing']
    : ['operator']

/** What a page knows of the person and the space its side is in. */
export type SideFacts = {
  person?: string
  /** What the person is called, whose initial leads Your account. */
  name?: string | null
  picture?: string
  admin?: boolean
  spaces?: Picked[]
  /** The apps here the person may open. */
  apps?: MarkedApp[]
  /** How many things the space's trash holds, where the page read it. */
  binned?: number
  /** Whether the platform takes sellers, which puts Selling in Manage. */
  shops?: boolean
  /** Whether a support contract covers the space. */
  support?: boolean
  /** How many Updates wait on the person in each space, once known. */
  waiting?: Counts
}

/** What a host that holds the side's rows in a page graph knows from them:
 * the person's spaces, the apps of `space`, their account, the Updates
 * waiting on them, and the space's trash. What no row has said yet is left
 * out. */
export let factsOf = (space: string, rows: {
  spaces?: Bundle[]
  apps?: Bundle[]
  account?: Bundle[]
  waiting?: Bundle[]
  binned?: Bundle[]
}): SideFacts => {
  let account = rows.account && accountOf(rows.account)
  return {
    ...rows.spaces && { spaces: pickedOf(rows.spaces) },
    ...rows.apps && { apps: appsOf(rows.apps, space) },
    ...account && { name: account.name, picture: account.picture },
    ...rows.waiting && { waiting: waitingCounts(rows.waiting) },
    ...rows.binned && { binned: rows.binned.length },
  }
}

/** Where the page is in the side. */
export type SidePlace = {
  /** The space the side is in, and its eid. */
  here: Picked
  space: string
  /** The page's address, which switching space keeps. */
  at: string
  /** The Operator's page or conversation shown. */
  current?: string[]
  /** The settings page shown. */
  setting?: Setting
  /** The app open beside the conversation. */
  app?: string
  /** The rows of the person's lists that wait on them (`Across`). */
  plus?: number
}

let VIEWS = ['updates', 'all', 'dashboard', 'tasks']

/** The side's sections for the page at `place`, from what it knows. */
export let sideTree = (
  env: Host,
  facts: SideFacts,
  { here, space, at, current = [], setting, app, plus }: SidePlace,
): {
  view?: SideView
  personal?: Section
  space: {
    picker: ReturnType<typeof sideParts>['picker']
    sections: Section[]
  }
  footer: Section[]
} => {
  let { slug, owner } = here
  let view: SideView = {
    person: facts.person ?? '',
    here,
    ...single(env) ? { single: true } : {},
    talk: {
      space,
      open: current.find((c) => c && !VIEWS.includes(c)) ?? 'new',
      app,
      all: current.includes('all'),
      at: serves(env, 'apps') ? `https://${spaceHost(env, slug)}` : '',
      here: at,
    },
    ...facts.waiting ? { counts: Object.fromEntries(facts.waiting) } : {},
  }
  let parts = sideParts(view, facts.spaces ?? [], facts.apps ?? [])
  let mine = !!setting && accountView(setting)
  let page = setting == 'new' ? 'apps' : setting
  let talk = (key: 'dashboard' | 'tasks' | 'updates', icon: Item['icon']) => ({
    href: key == 'dashboard' ? dashboardPath(slug) : talkPath(key, slug),
    current: current.includes(key),
    icon,
    label: viewTitles[key],
    names: viewTitles[key],
  })
  let drawn = (view: ManageView, item: Item) => serves(env, view) ? [item] : []
  let managed = managing({ ...facts, owner }).filter((key) => serves(env, key))
  let pages = managed.map((key): Item => ({
    href: managePath(key, slug),
    label: viewTitles[key],
    names: viewTitles[key],
    icon: glyphs[key],
    current: page == key,
    ...key == 'trash' ? { count: facts.binned ?? 0, tally: 'binned' } : {},
    // The Operator's settings wait on its store, which a cold Operator takes
    // a second to open: kept ready from the other settings pages.
    ready: key == 'operator' && !!page && !mine || undefined,
  }))
  return {
    view: facts.person ? view : undefined,
    personal: parts.personal,
    space: {
      picker: parts.picker,
      sections: [
        {
          id: 'side-operator',
          label: here.title || slug,
          items: [
            ...drawn('dashboard', talk('dashboard', icons['layout-grid'])),
            {
              href: chatPath(slug),
              current: !setting && !app &&
                !current.some((c) => VIEWS.includes(c)),
              icon: icons['message-circle'],
              label: here.operator || 'Operator',
            },
            ...drawn('tasks', talk('tasks', icons['list-checks'])),
            ...drawn('updates', {
              ...talk('updates', icons.bell),
              across: { slug, count: countOf(facts.waiting, slug), plus },
            }),
            ...pages.length
              ? [{
                href: pages[0].href,
                names: pages[0].names,
                icon: icons['sliders-horizontal'],
                label: 'Manage',
                items: pages,
              }]
              : [],
          ],
        },
        ...parts.apps
          ? [{
            ...parts.apps,
            all: owner
              ? { href: managePath('apps', slug), label: 'Manage apps' }
              : undefined,
          }]
          : [],
      ],
    },
    footer: !facts.admin && !serves(env, 'account') ? [] : [{
      id: 'side-account',
      label: 'Account',
      items: [
        ...facts.admin
          ? [{ href: ADMIN, icon: icons.shield, label: 'Admin' }]
          : [],
        ...drawn('account', {
          href: managePath('account'),
          label: viewTitles.account,
          names: viewTitles.account,
          icon: icons.user,
          avatar: facts.person && facts.name?.trim()
            ? {
              person: facts.person,
              name: facts.name.trim(),
              picture: facts.picture,
            }
            : undefined,
          current: mine,
        }),
      ],
    }],
  }
}

/** The address of the site's help, opened from Your account. */
export let helpAt = (env: Host): string => url(env, '/help')
