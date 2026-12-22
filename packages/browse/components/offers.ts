// What packages offer the app's places from their `./views` facets, beside
// their renderers: the owner's home page, the tabs on what their views draw
// and the pages the sidebar lists. The door sets them once, before the app
// paints (./inspect.tsx `contribute`); a config whose packages offer none
// leaves `/` the host's own list and every entity on the app's own tabs.
import type { Bundle, Io } from '@yaks/inspect'
import type { Destination } from '../navigation.ts'

/** A view a package offers as a place: a tab on each entity it draws. */
export type Offer = {
  /** the view drawn there */
  view: string
  /** the glyph its tab or sidebar line wears, by name (./icons.tsx) */
  icon: string
  /** how many things wait there for the entity drawn: a hook, called as the
   * place paints, through the same `io` as the package's views; undefined
   * while it is unknown */
  waiting?: (e: Bundle, io: Io) => number | undefined
}

/** The owner's home page: `/` draws the owner in `view`, or lists what
 * `query` finds for them (`empty` where it finds nothing), and the sidebar's
 * first line is `name`, wearing `icon` and what waits there. */
export type Home = Omit<Offer, 'view'> & {
  name: string
  view?: string
  query?: (owner: string) => string
  empty?: string
}

/** A line under home that leads to one entity, such as a conversation. */
export type Pin = { eid: string; name: string; icon: string }

/** The pins a package offers now: a hook, called as the sidebar paints. */
export type Pinned = (io: Io) => Pin[]

let offered: {
  home?: Home
  tabs: Offer[]
  destinations: Destination[]
  pinned: Pinned[]
  ranking?: string
} = { tabs: [], destinations: [], pinned: [] }

/** Set what the configured packages offer: a home page, and every tab and
 * destination in the order the packages come. The function returned puts
 * back what was offered before. */
export let offerPlaces = (
  { home, tabs = [], destinations = [], pinned = [], ranking }: {
    home?: Home
    tabs?: Offer[]
    destinations?: Destination[]
    pinned?: Pinned[]
    ranking?: string
  },
): () => void => {
  let prior = offered
  offered = { home, tabs, destinations, pinned, ranking }
  return () => {
    offered = prior
  }
}

/** The home page a package offers, if one does. */
export let homeOffer = (): Home | undefined => offered.home

/** The `.order=` a package offers for lists of open tasks. Only a host whose
 * packages rank that way offers one: a store without the ranking refuses it. */
export let rankingOffer = (): string | undefined => offered.ranking

/** The pins packages offer, in the order the packages come. */
export let pinnedOffers = (): Pinned[] => offered.pinned

/** The tabs packages offer, ahead of the app's own. */
export let tabOffers = (): Offer[] => offered.tabs

/** The pages packages list in the sidebar. */
export let destinationOffers = (): Destination[] => offered.destinations
