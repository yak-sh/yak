// Where a link pressed in the sidebar leads on the phone, and where in the
// sidebar a page shown is: read from its address as yaks.app's own router reads
// it (@yaks/platform/routes).
import { url } from '@yaks/platform/host'
import { accountView, managed, spaced } from '@yaks/platform/routes'
import type { Setting } from '@yaks/platform/routes'
import type { SidePlace } from '@yaks/dashboard/side-tree'

let routed = (path: string): ReturnType<typeof managed> => {
  let at = managed(path) ?? spaced(path)
  return at && 'moved' in at ? routed(at.moved) : at
}

/** What a link opens: the space it is in, where it names one, and there its
 * Operator's conversation, an app, or a page on the web; or the Updates of
 * every space, a tab here, whose history is on the web. */
export type Going =
  & { space?: string }
  & ({ chat: true } | { updates: true } | { app: string } | { url: string })

export let going = (href: string): Going => {
  let to = new URL(href, url())
  let at = to.origin == url() ? routed(to.pathname) : null
  if (!at) return { url: to.href }
  let asked = to.searchParams
  let space = 'space' in at
    ? at.space
    : asked.get('space') ?? asked.get('in') ?? undefined
  if ('view' in at && at.view == 'operator' && at.open == 'new') {
    let app = asked.get('app')
    return app ? { space, app } : { space, chat: true }
  }
  let history = ['q', 'dismissed', 'snoozed'].some((k) => asked.has(k))
  if ('updates' in at && !history) return { space, updates: true }
  return { space, url: to.href }
}

/** What a notification's page names on the person's Updates, an update or what
 * one is about, '' where it names none, or nothing where it opens a
 * conversation. */
export let updateIn = (href: string): string | undefined => {
  let { pathname, hash } = new URL(href)
  return pathname.endsWith('/updates')
    ? hash.replace(/^#(ask-|u-)?/, '')
    : undefined
}

/** Where a page on the web stands in the sidebar. */
export let placed = (
  href: string,
): Pick<SidePlace, 'at' | 'current' | 'setting'> => {
  let to = new URL(href, url())
  let path = to.pathname + to.search
  let at = to.origin == url() ? routed(to.pathname) : null
  if (at && 'updates' in at) return { at: path, current: ['all'] }
  let view = at && ('account' in at ? at.account : 'view' in at && at.view)
  if (!view || view == 'operator' && at && 'open' in at && at.open) {
    return { at: path }
  }
  return accountView(view) ||
      !['dashboard', 'updates', 'tasks', 'matches', 'versions'].includes(view)
    ? { at: path, setting: view as Setting }
    : { at: path, current: [view] }
}
