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
