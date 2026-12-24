/**
 * Friends in an app's side-car (@yaks/operator/app-sidecar): an app at
 * `<space>.yaks.app/<app>/` cannot reach the person's friends, presence and
 * messages, which live in yaks.app's page graph, so its friends pane frames
 * a yaks.app page that holds the friends dock (./friends-dock-view.ts) and
 * the invite that adds a friend (./invite-view.ts), the pane the friends tab
 * and the gift tab share. The two talk by postMessage, each message named
 * `FRIENDS_MESSAGE`:
 *
 * - the frame says `ready`, then the friends tab's words and face (`tab`),
 *   how tall its pane would stand (`size`), `open` naming the tab whose pane
 *   it turned to (Add a friend turns the dock to the invite), and `close`
 *   when the person shut it (Escape);
 * - the app's page says which of the two is open, or none (`view`).
 *
 * The page is framed only by the platform's own hostnames, whose pages carry
 * the person's yaks.app session, and it says everything to the one it named.
 *
 * @module
 */
import { fragment } from '@yaks/ui/navigable'

/** The platform's page of the friends dock, framed in an app's side-car. */
export let FRIENDS_PANE = '/_friends-pane'

/** The name each message between the frame and its parent carries. */
export let FRIENDS_MESSAGE = 'yaks-friends'

/** The side-car's tab and pane the friends dock draws into. */
export let FRIENDS_TAB = 'friends'

/** The name the side-car's open pane goes by in a page's address
 * (@yaks/ui/navigable). */
export let PANE = 'pane'

/** What the address names open in the side-car: a tab's pane, or a
 * friend's conversation in the friends pane. */
export let paneValue = (tab: string, friend?: string): string =>
  friend ? `${tab}/${friend}` : tab

/** The address fragment that opens `tab`'s pane, or `friend`'s
 * conversation in it: `#pane=invite`, `#pane=friends/…`. */
export let paneAddress = (tab: string, friend?: string): string =>
  fragment(PANE, paneValue(tab, friend))

/** The mark on the friends tab's face, which the dock draws into. */
export let FACE = 'data-dock-face'

/** What the frame says to its parent, beside the name. */
export type Told =
  | { type: 'ready' | 'close' }
  | { type: 'open'; tab: string }
  | { type: 'tab'; label: string; face: string }
  | { type: 'size'; tall: boolean; height: number }

/** The tab the app's page says is open (`view`): its name, or none. A page
 * from before the gift shared the pane says only whether friends is. */
export let viewed = (open: unknown): string | undefined =>
  open === true ? FRIENDS_TAB : typeof open == 'string' ? open : undefined

/** The frame's address for the app's page at `origin`, on the platform at
 * `platform`. */
export let paneUrl = (platform: string, origin: string): string => {
  let to = new URL(FRIENDS_PANE, platform)
  to.searchParams.set('origin', origin)
  return to.href
}

/**
 * The parent `origin` names, if it is one of the platform's own hostnames
 * under `apex`: what may frame the pane, and the one it talks to.
 *
 * ```ts
 * import { paneParent } from '@yaks/platform/friends-pane'
 * import { equal } from '@yaks/testing'
 *
 * equal(paneParent('https://acme.yaks.app', 'yaks.app'), 'https://acme.yaks.app')
 * equal(paneParent('https://yaks.app', 'yaks.app'), 'https://yaks.app')
 * equal(paneParent('https://acme.yaks.app.evil.com', 'yaks.app'), undefined)
 * equal(paneParent('http://acme.yaks.app', 'yaks.app'), undefined)
 * equal(paneParent('https://shop.example.com', 'yaks.app'), undefined)
 * equal(paneParent(null, 'yaks.app'), undefined)
 * ```
 */
export let paneParent = (
  origin: string | null | undefined,
  apex: string,
): string | undefined => {
  let at = origin ? URL.parse(origin) : null
  if (!at || at.protocol != 'https:' || at.origin != origin) return undefined
  let host = at.hostname
  return host == apex || host.endsWith('.' + apex) ? at.origin : undefined
}
