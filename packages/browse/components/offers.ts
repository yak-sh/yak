// What packages offer the app's places from their `./views` facets, beside
// their renderers: the owner's home page, the tabs on what their views draw
// and the pages the sidebar lists. The door sets them once, before the app
// paints (./inspect.tsx `contribute`); a config whose packages offer none
// leaves `/` the host's own list and every entity on the app's own tabs.
import { filled, used } from '@yaks/fp/fills'
import { owner } from '../live.ts'
import { vocab } from '../types.ts'
import type { Bundle, Io } from '@yaks/inspect'
import type { Item } from '@yaks/dashboard/places'
import type { Makes } from '@yaks/ui/SideNav'
import type { Update } from '@yaks/dashboard/update-rows'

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

/** The owner's home page: `/` draws the owner in `view`, or the Updates
 * `updates` reads for them (`empty` where there are none), and the sidebar's
 * first line is `label`, wearing `icon` and what waits there. */
export type Home =
  & Pick<Item, 'label' | 'icon'>
  & {
    /** `Offer.waiting`, leaving out what the owner has put away. */
    waiting?: (
      e: Bundle,
      io: Io,
      away?: Set<string>,
    ) => number | undefined
    view?: string
    /** A hook: none while the store has not answered. */
    updates?: (owner: string, io: Io) => Update[] | undefined
    empty?: string
  }

/** The lines under home that lead to one entity each, such as a
 * conversation: a hook, called as the sidebar paints. */
export type Pinned = (io: Io) => Item[]

/** What puts an Update out of sight, where a configured package can
 * (@yaks/notify `./views`): without it, no card offers to. */
export type Aside = {
  /** A person's row for each of `targets` they have one for. A hook. */
  held: (io: Io, actor: string, targets: string[]) => Map<string, string>
  /** What is out of their sight, undefined until it is read. A hook. */
  away: (io: Io, actor: string, now: number) => Set<string> | undefined
  archive: (actor: string, target: string, had?: string) => Bundle[]
  snooze: (
    actor: string,
    target: string,
    until: string,
    had?: string,
  ) => Bundle[]
}

let offered: {
  home?: Home
  tabs: Offer[]
  places: Item[]
  pinned: Pinned[]
  makes: Makes[]
  ranking?: string
  aside?: Aside
} = { tabs: [], places: [], pinned: [], makes: [] }

/** Set what the configured packages offer: a home page, and every tab and
 * place in the order the packages come. The function returned puts back what
 * was offered before. */
export let offerPlaces = (
  { home, tabs = [], places = [], pinned = [], makes = [], ranking, aside }: {
    home?: Home
    tabs?: Offer[]
    places?: Item[]
    pinned?: Pinned[]
    makes?: Makes[]
    ranking?: string
    aside?: Aside
  },
): () => void => {
  let prior = offered
  offered = filled({ home, tabs, places, pinned, makes, ranking, aside })
  return () => {
    offered = prior
  }
}

/** The home page a package offers, if one does. It is drawn for the owner, so a
 * host that names none (a page that only reads) lists its store at `/`. */
export let homeOffer = (): Home | undefined =>
  owner.value ? used(offered).home : undefined

/** The `.order=` a package offers for lists of open tasks. Only a host whose
 * packages rank that way offers one: a store without the ranking refuses it. */
export let rankingOffer = (): string | undefined => used(offered).ranking

/** The pins packages offer, in the order the packages come. */
export let pinnedOffers = (): Pinned[] => used(offered).pinned

/** The tabs packages offer, ahead of the app's own. */
export let tabOffers = (): Offer[] => used(offered).tabs

/** The pages packages list in the sidebar, but for those that read a component
 * this store does not declare: a config may take only some of a package's
 * words, and its views come whole. */
export let destinationOffers = (): Item[] =>
  used(offered).places.filter((p) =>
    (p.needs ?? []).every((n) => vocab.comp(n))
  )

/** What people make by hand in this store: what each page packages list makes,
 * and the kinds they offer beside those. */
export let makesOffers = (): Makes[] => [
  ...destinationOffers().flatMap((p) => p.page?.makes ?? []),
  ...used(offered).makes,
]

/** How Updates are put away, where a package offers it. */
export let asideOffer = (): Aside | undefined => used(offered).aside
