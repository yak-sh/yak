// The places the sidebar offers, as @yaks/dashboard's lines: home, the
// destinations, and the schema. A destination is a page at `/?page=<key>`: a
// list of what a query finds, a package's page part above it, or that part
// alone. Browse offers the ones that read its own words (favorites, recent
// edits, sessions); a package offers its own from its `./views` facet as
// `places`, so a tracker lists its bugs without Browse knowing a bug.
// A favorite is a facet, so marking a task never changes its kind, id, or
// renderer.
import type { Item } from '@yaks/dashboard/places'
import { queryAt, querySearch } from '@yaks/query'
// @ts-types="@yaks/ui/lucide"
import Bot from 'lucide/dist/esm/icons/bot.mjs'
// @ts-types="@yaks/ui/lucide"
import Clock from 'lucide/dist/esm/icons/clock.mjs'
// @ts-types="@yaks/ui/lucide"
import Database from 'lucide/dist/esm/icons/database.mjs'
// @ts-types="@yaks/ui/lucide"
import Plus from 'lucide/dist/esm/icons/plus.mjs'
// @ts-types="@yaks/ui/lucide"
import Settings from 'lucide/dist/esm/icons/settings.mjs'
// @ts-types="@yaks/ui/lucide"
import Star from 'lucide/dist/esm/icons/star.mjs'
import type { Vocab } from '@yaks/vocab'
import type { Change, Ent } from './types.ts'

export let favoriteChange = (e: Ent): Change => ({
  eid: e.eid,
  name: 'favorite',
  comp: e.favorite ? null : {},
})

export let favoriteLabel = (e: Ent) =>
  e.favorite ? 'remove from favorites' : 'add to favorites'

/** The address of the destination `key`, a page at `/?page=<key>`: what the
 * sidebar line that opens it says it holds (`Item.page`). */
export let destinationPath = (key: string): string =>
  `/${querySearch('', { page: key })}`

/** The destinations, in the sidebar's order: Browse's own personal ones
 * (favorites, then what this person opened lately), each package's in config
 * order, then the sessions; an address once, the first offer kept. */
export let destinations = (
  vocab: Vocab,
  _actor: string | undefined,
  sessions: string,
  contributed: Item[],
): Item[] => {
  let seen = new Set<string>()
  return [
    ...vocab.comp('favorite')
      ? [{
        href: destinationPath('favorites'),
        label: 'Favorites',
        icon: Star,
        page: { query: '.favorite *' },
      }]
      : [],
    ...vocab.comp('updated')
      ? [{
        href: destinationPath('recent'),
        label: 'Recent',
        icon: Clock,
        page: { query: '.updated * .order=-updated.at .limit=50' },
      }]
      : [],
    ...contributed,
    ...sessions
      ? [{
        href: destinationPath('sessions'),
        label: 'Sessions',
        icon: Bot,
        page: { query: sessions, view: 'Sessions.Controls' },
      }]
      : [],
  ].filter((d) => !seen.has(d.href) && !!seen.add(d.href))
}

/** The destination an address is: `/?page=<key>` and nothing else. */
export let destinationAt = (at: string, all: Item[]): Item | undefined => {
  let page = pageAt(at)?.get('page')
  return page ? all.find((d) => d.href == destinationPath(page)) : undefined
}

// Page selectors are plain parameters; query clauses carry a sigil.
// Entity-page view parameters remain on their path.
let pageAt = (at: string): URLSearchParams | undefined => {
  let url = new URL(at, 'http://x')
  let { query, state } = queryAt(url.search)
  return url.pathname == '/' && query == null ? state : undefined
}
/** The schema: the inspector's map of how the data is made. */
export let schemaPath = destinationPath('map')
export let configPath = destinationPath('config')
export let configAt = (at: string): boolean =>
  pageAt(at)?.get('page') == 'config'
export let schemaAt = (at: string): boolean => pageAt(at)?.get('page') == 'map'

/** New entities, made in an entity or like one, each named by human id or eid. */
/// newAt('/?page=new') -> {}
/// newAt('/?page=new&in=T-1&like=T-2') -> {in: 'T-1', like: 'T-2'}
/// newAt('/?page=map') -> undefined
export let newAt = (at: string): { in?: string; like?: string } | undefined => {
  let state = pageAt(at)
  if (state?.get('page') != 'new') return undefined
  return Object.fromEntries(
    ['in', 'like'].flatMap((k) => state.get(k) ? [[k, state.get(k)!]] : []),
  )
}
/// newPath({in: 'T-1', like: undefined}) -> '/?page=new&in=T-1'
export let newPath = (at: { in?: string; like?: string } = {}): string =>
  `/${
    querySearch('', {
      page: 'new',
      ...Object.fromEntries(Object.entries(at).filter(([, v]) => v)),
    })
  }`

/** Every line in the sidebar: home, new, the destinations, the schema. */
export let places = (
  home: Item,
  all: Item[],
  schema: boolean,
  configuration = false,
): Item[] => [
  home,
  { href: newPath(), label: 'New', icon: Plus },
  ...all,
  ...schema ? [{ href: schemaPath, label: 'Schema', icon: Database }] : [],
  ...configuration
    ? [{ href: configPath, label: 'Configuration', icon: Settings }]
    : [],
]

/** The sidebar line an address lights: its own, or none for a search. */
export let placeAt = (at: string, all: Item[]): Item | undefined => {
  let url = new URL(at, 'http://x')
  let path = url.pathname + (url.search == '?' ? '' : url.search)
  return all.find((p) => p.href == path)
}
