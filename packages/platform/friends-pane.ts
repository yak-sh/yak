/**
 * Friends in an app's side-car (./app-sidecar.ts): an app at
 * `<space>.yaks.app/<app>/` cannot reach the person's friends, presence and
 * messages, which live in yaks.app's page graph, so its friends pane frames
 * a yaks.app page that holds the friends dock alone (./friends-dock-view.ts),
 * and the two talk by postMessage, each message named `FRIENDS_MESSAGE`:
 *
 * - the frame says `ready`, then the tab's words and face (`tab`), how tall
 *   its pane would stand (`size`), and `close` when the person shut it
 *   (Escape);
 * - the app's page says whether the pane is open (`view`).
 *
 * The page is framed only by the platform's own hostnames, whose pages carry
 * the person's yaks.app session, and it says everything to the one it named.
 *
 * @module
 */

/** The platform's page of the friends dock, framed in an app's side-car. */
export let FRIENDS_PANE = '/_friends-pane'

/** The name each message between the frame and its parent carries. */
export let FRIENDS_MESSAGE = 'yaks-friends'

/** The side-car's tab and pane the friends dock draws into. */
export let FRIENDS_TAB = 'friends'

/** The mark on the friends tab's face, which the dock draws into. */
export let FACE = 'data-dock-face'

/** What the frame says to its parent, beside the name. */
export type Told =
  | { type: 'ready' | 'close' }
  | { type: 'tab'; label: string; face: string }
  | { type: 'size'; tall: boolean; height: number }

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
