import { SLUG } from './names.ts'
import { chatPath, managed, managePath, spaced, talkPath } from './routes.ts'

export let SWITCH_FROM = 'switch-from'

/** A canvas link can open directly to the released app. */
export let LIVE_TAB = 'live'

/** The app beside the conversation at `open`. */
export let aboutPath = (
  space: string,
  app: string,
  open = 'new',
  tab?: string | null,
) =>
  `${chatPath(space, open)}?app=${encodeURIComponent(app)}` +
  (tab ? `&tab=${encodeURIComponent(tab)}` : '')

/** An installed dashboard opens the released app in its own window. */
export let liveAppPath = (space: string, app: string): string =>
  `${aboutPath(space, app, 'new', LIVE_TAB)}#app`

type App = {
  slug: string
  eid: string
  installed?: { of: string | null } | null
}

let origin = (app: App) => app.installed?.of ?? app.eid

/** The corresponding page of another space. A sidebar link can leave its
 * target's roster to the server, which resolves it when the link is opened. */
export let switchPage = (
  current: { href: string; app?: App },
  target: { slug: string; owner?: boolean; apps?: readonly App[] },
): string => {
  let { slug, owner, apps } = target
  let here = new URL(current.href, 'https://yaks.app')
  let at = managed(here.pathname) ?? spaced(here.pathname)
  if (at && 'account' in at) {
    return `${managePath(at.account)}?space=${encodeURIComponent(slug)}`
  }
  if (at && 'updates' in at) {
    return `${talkPath('updates')}?in=${encodeURIComponent(slug)}`
  }
  if (!at || !('space' in at)) return chatPath(slug)
  if (at.view == 'operator' && at.open) {
    if (at.space == slug) return here.pathname + here.search
    let app = here.searchParams.get('app')
    if (!app || !SLUG.test(app)) return chatPath(slug)
    let tab = here.searchParams.get('tab')
    if (!apps) {
      return `${aboutPath(slug, app, 'new', tab)}&${SWITCH_FROM}=${at.space}`
    }
    let from = current.app && origin(current.app)
    let match = apps.find((a) => a.slug == app) ??
      (from ? apps.find((a) => origin(a) == from) : undefined)
    return match ? aboutPath(slug, match.slug, 'new', tab) : chatPath(slug)
  }
  if (at.view == 'versions') return talkPath('dashboard', slug)
  if (
    at.view == 'dashboard' || at.view == 'matches' || at.view == 'updates' ||
    at.view == 'tasks'
  ) {
    return talkPath(at.view, slug)
  }
  return managePath(
    !owner ? 'operator' : at.view == 'new' ? 'apps' : at.view,
    slug,
  )
}
