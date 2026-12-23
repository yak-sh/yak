/** The directory's pages, shared by its sidebar and site search. */
import type { IconName } from './icons.ts'
import { ADMIN } from './routes.ts'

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
  icon: IconName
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
