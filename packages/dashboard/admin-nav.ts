/** The directory's pages, shared by its sidebar and site search. */
import type { ReactNode } from 'react'
import { ADMIN } from '@yaks/platform/routes'

/** The icon each of the admin's pages goes by. */
export type AdminIcon =
  | 'bot'
  | 'chart-no-axes-column-increasing'
  | 'eye'
  | 'globe'
  | 'layout-grid'
  | 'mail'
  | 'message-square'
  | 'phone'
  | 'qr-code'
  | 'receipt'
  | 'users'

export let directoryLists = {
  people: { title: 'People', icon: 'users' },
  spaces: { title: 'Spaces', icon: 'globe' },
  apps: { title: 'Apps', icon: 'layout-grid' },
} as const
export type List = keyof typeof directoryLists

let pages = {
  ...directoryLists,
  sessions: { title: 'Sessions', icon: 'message-square' },
  spending: { title: 'Spending', icon: 'receipt' },
  'operator-timings': { title: 'Operator timings', icon: 'message-square' },
  calls: { title: 'Calls', icon: 'phone' },
  'support-contracts': { title: 'Support contracts', icon: 'receipt' },
  funnel: { title: 'Funnel', icon: 'chart-no-axes-column-increasing' },
  visits: { title: 'Visits', icon: 'eye' },
  invites: { title: 'Invites', icon: 'qr-code' },
  builds: { title: 'Visitor builds', icon: 'bot' },
  letters: { title: 'Letters', icon: 'mail' },
  replays: { title: 'Replays', icon: 'eye' },
} as const
export type AdminPage = keyof typeof pages

export let adminPages = (tests = false): {
  key: AdminPage
  href: string
  title: string
  icon: AdminIcon
}[] =>
  (Object.keys(pages) as AdminPage[]).map((key) => {
    let tested = tests && (Object.hasOwn(directoryLists, key) ||
      ['sessions', 'spending', 'invites', 'builds'].includes(key))
    return {
      key,
      href: `${ADMIN}/${key}${tested ? '?tests=1' : ''}`,
      ...pages[key],
    }
  })

/** Whether a path's first part names one of the lists. */
export let isList = (s: string): s is List => Object.hasOwn(directoryLists, s)

/** An admin page drawn, for the host's desk to frame: its title and the bar's
 * search and tabs, its body, and what it is answered with. */
export type AdminView = {
  title: string
  search?: ReactNode
  tabs?: ReactNode
  body: ReactNode
  status: number
}
export let adminView = (
  heading: string | Pick<AdminView, 'title' | 'search' | 'tabs'>,
  body: ReactNode,
  status = 200,
): AdminView => ({
  ...typeof heading == 'string' ? { title: heading } : heading,
  body,
  status,
})
