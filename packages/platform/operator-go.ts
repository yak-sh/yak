/** Destinations the Operator can offer on a conversation's live reply. */
import { minted } from '@yaks/graph'
import { SLUG } from './names.ts'
import {
  managePath,
  type Setting,
  type Talk,
  talkPath,
  taskEntityPath,
} from './routes.ts'
import { aboutPath } from './space-switch.ts'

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
  | { kind: 'manage'; tab: Tab }
  | { kind: 'entity'; entity: string }

export type Go = {
  turn: string
  at: string
  to: Destination
  app?: string
  following?: 'started' | 'worked'
}

export let destination = (raw: unknown): Destination | undefined => {
  if (!raw || typeof raw != 'object') return
  let { kind, app, tab, entity } = raw as Record<string, unknown>
  if (
    (kind == 'app' || kind == 'chat') && typeof app == 'string' &&
    SLUG.test(app)
  ) return { kind: kind == 'app' ? 'app' : 'chat', app }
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

/** An app's own page, where a view of that app is the app itself. */
export type Home = { app: string; at: string }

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
  let address = new URL(goPath(to, space, conversation), base)
  if (phone && (to.kind == 'app' || to.kind == 'chat')) address.hash = 'app'
  return address
}

/** Whether a destination is the view the person already has: the page at its
 * address, or, from beside an app's page (`app`), a view of that app, which
 * opens in place. Such a destination is no move and no offer. */
export let alreadyShown = (
  to: Destination,
  address: URL,
  page?: string,
  app?: string,
): boolean => to.kind == 'app' && to.app == app || address.href == page
