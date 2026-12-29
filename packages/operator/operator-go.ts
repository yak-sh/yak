/** Destinations the Operator can offer on a conversation's live reply. */
import { minted } from '@yaks/graph'
import { SLUG } from '@yaks/platform/names'
import {
  draftPreview,
  managePath,
  type Setting,
  type Talk,
  talkPath,
  taskEntityPath,
} from '@yaks/platform/routes'
import { aboutPath } from '@yaks/dashboard/space-switch'

export let manageTabs = [
  'apps',
  'people',
  'connections',
  'visits',
  'selling',
  'billing',
  'domains',
  'settings',
  'trash',
  'dashboard',
  'updates',
  'tasks',
  'matches',
  'profile',
  'friends',
  'invite',
] as const satisfies readonly (Setting | Talk)[]

type Tab = typeof manageTabs[number]
export type Destination =
  | { kind: 'app' | 'chat'; app: string }
  | { kind: 'draft'; app: string; draft: string }
  | { kind: 'manage'; tab: Tab }
  | { kind: 'entity'; entity: string }

export type Go = {
  turn: string
  at: string
  to: Destination
  app?: string
  following?: 'started' | 'worked' | 'released'
}

export let destination = (raw: unknown): Destination | undefined => {
  if (!raw || typeof raw != 'object') return
  let { kind, app, tab, entity, draft } = raw as Record<string, unknown>
  if (
    (kind == 'app' || kind == 'chat') && typeof app == 'string' &&
    SLUG.test(app)
  ) return { kind: kind == 'app' ? 'app' : 'chat', app }
  if (
    kind == 'draft' && typeof app == 'string' && SLUG.test(app) &&
    typeof draft == 'string' && minted(draft)
  ) return { kind: 'draft', app, draft }
  if (kind == 'manage' && manageTabs.includes(tab as Tab)) {
    return { kind: 'manage', tab: tab as Tab }
  }
  if (kind == 'entity' && typeof entity == 'string' && minted(entity)) {
    return { kind: 'entity', entity }
  }
}

let talkTabs = new Set<Tab>(['dashboard', 'updates', 'tasks', 'matches'])

/** Address a view in the current space using the platform's ordinary routes.
 * An app can stay beside the conversation that opened it, and an app chat
 * opens the main conversation filtered to that app. */
export let goPath = (
  to: Destination,
  space: string,
  conversation?: string,
): string => {
  switch (to.kind) {
    case 'app':
    case 'draft':
      return aboutPath(space, to.app, conversation)
    case 'chat':
      return aboutPath(space, to.app)
    case 'entity':
      return taskEntityPath(space, to.entity)
    case 'manage':
      return talkTabs.has(to.tab)
        ? talkPath(to.tab as Talk, space)
        : managePath(to.tab as Setting, space)
  }
}

/** An app's own page, where a view of that app is the app itself: the app's
 * slug, its mount, and the page the person is on (`here`), live or in a
 * draft's link, which a draft of it opens at. */
export type Home = { app: string; at: string; here?: string }

/** Where `href` is within the app mounted at `at`, live or in one of its
 * draft's links (`/<app>/~<code>/`), or '' outside it. */
/// placeIn('https://s.yaks.app/m/', 'https://s.yaks.app/m/lists/1?x=2#y') -> 'lists/1?x=2#y'
/// placeIn('https://s.yaks.app/m/', 'https://s.yaks.app/m/~k3f9x2ab7q1z/lists') -> 'lists'
/// placeIn('https://s.yaks.app/m/', 'https://s.yaks.app/other/') -> ''
/// placeIn('https://s.yaks.app/m/', 'https://s.yaks.app/m/') -> ''
export let placeIn = (at: string, href: string): string => {
  let here = new URL(href), mount = new URL(at)
  if (here.origin != mount.origin) return ''
  if (!here.pathname.startsWith(mount.pathname)) return ''
  let path = here.pathname.slice(mount.pathname.length).replace(
    /^~[a-z0-9]+\/?/,
    '',
  )
  return path + here.search + here.hash
}

/** Where a destination opens. From inside an app's page (`home`), a view of
 * that app is the app at its mount; every other view, and every view from
 * the platform, is the platform's page for it. */
export let goUrl = (
  to: Destination,
  space: string,
  base: string,
  conversation?: string,
  phone = false,
  home?: Home,
): URL => {
  if (home && to.kind == 'app' && to.app == home.app) return new URL(home.at)
  // A draft of the app open in front of the person opens their own link to
  // it, at the page they are on.
  if (home && to.kind == 'draft' && to.app == home.app) {
    let path = home.here ? placeIn(home.at, home.here) : ''
    return new URL(
      draftPreview(to.app, to.draft, {
        space,
        ...path ? { path } : {},
      }),
      base,
    )
  }
  let address = new URL(goPath(to, space, conversation), base)
  if (phone && to.kind != 'manage' && to.kind != 'entity') address.hash = 'app'
  return address
}

/** The offer a reply's step makes: the first of `moves` whose destination
 * opens (`open`) somewhere the person is not (`shown`) and whose turn is not
 * yet taken (`take`), or the first already in view, which takes nothing. A
 * turn's offer can change as its tools land (a read offers the app, then its
 * write offers the draft), so an offer that would not move the page leaves
 * the turn for the one after it. */
export let nextOffer = (
  moves: Go[],
  take: (turn: string) => boolean,
  open: (to: Destination) => URL,
  shown: (to: Destination, address: URL) => boolean,
): { move: Go; to: Destination; address: URL; shown: boolean } | undefined => {
  for (let move of moves) {
    let to = destination(move.to)
    if (!to) continue
    let address = open(to)
    if (shown(to, address)) return { move, to, address, shown: true }
    if (take(move.turn)) return { move, to, address, shown: false }
  }
}

/** Whether a destination is the view the person already has: the page at its
 * address, the draft the page shows (`page.draft`), or, from beside an app's
 * page (`app`), a view of that app, which opens in place. Such a destination
 * is no move and no offer. */
export let alreadyShown = (
  to: Destination,
  address: URL,
  page?: { page: string; draft?: string },
  app?: string,
): boolean =>
  to.kind == 'app' && to.app == app ||
  to.kind == 'draft' && to.draft == page?.draft ||
  address.href == page?.page
