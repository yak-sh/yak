import { fragment } from '@yaks/ui/navigable'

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
