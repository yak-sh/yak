// What a host of a person's own calls their conversation's page.
import type { Upgrade } from '@yaks/api'

/** The page's name in its address, where the host's config gives none. */
export let BOX = 'box'

/** What the page is called here, and how its sockets open. */
export type PageOptions = {
  slug?: string
  title?: string
  operator?: string
  /** the persona the conversation wears, by eid or id; it is filed in the
   * project that persona is at home in */
  persona?: string
  upgrade?: Upgrade
}
