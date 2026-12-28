// The places the sidebar offers, as @yaks/dashboard's lines: home, the
// destinations, and the schema. A destination is a page at `/<key>`: a
// list of what a query finds, a package's page part above it, or that part
// alone. Browse offers the ones that read its own words (favorites, recent
// edits, sessions); a package offers its own from its `./views` facet as
// `places`, so a tracker lists its bugs without Browse knowing a bug.
// A favorite is a facet, so marking a task never changes its kind, id, or
// renderer.
import type { Item } from '@yaks/dashboard/places'
import { recentQuery } from './pages.ts'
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

/** The address of the destination `key`, a page at `/<key>`: what the
 * sidebar line that opens it says it holds (`Item.page`). */
export let destinationPath = (key: string): string =>
  `/${encodeURIComponent(key)}`

/** The destinations, in the sidebar's order: Browse's own personal ones
 * (favorites, then recent changes), each package's in config
 * order, then the sessions; an address once, the first offer kept. */
export let destinations = (
  vocab: Vocab,
  sessions: string,
  contributed: Item[],
): Item[] => {
  let recent = recentQuery(vocab)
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
    ...recent
      ? [{
        href: destinationPath('recent'),
        label: 'Recent',
        icon: Clock,
        page: { query: recent },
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

/** The destination named by an address, independent of page state. */
export let destinationAt = (at: string, all: Item[]): Item | undefined => {
  let path = new URL(at, 'http://x').pathname
  return all.find((d) => d.href == path)
}

export let schemaPath = destinationPath('map')
export let configPath = destinationPath('config')
export let configAt = (at: string): boolean =>
  new URL(at, 'http://x').pathname == configPath
export let schemaAt = (at: string): boolean =>
  new URL(at, 'http://x').pathname == schemaPath

/** New entities: made in an entity or like one, each named by human id or eid,
 * or as one that belongs in the list the query `from` finds. */
/// newAt('/new') -> {}
/// newAt('/new?in=T-1&like=T-2') -> {in: 'T-1', like: 'T-2'}
/// newAt('/map') -> undefined
/// newAt(newPath({from: '.task&.filed.project=P-1'})) -> {from: '.task&.filed.project=P-1'}
export let newAt = (
  at: string,
): { in?: string; like?: string; from?: string } | undefined => {
  let url = new URL(at, 'http://x')
  if (url.pathname != '/new') return undefined
  let { state } = queryAt(url.search)
  return Object.fromEntries(
    ['in', 'like', 'from'].flatMap((k) =>
      state.get(k) ? [[k, state.get(k)!]] : []
    ),
  )
}
/// newPath({in: 'T-1', like: undefined}) -> '/new?in=T-1'
export let newPath = (
  at: { in?: string; like?: string; from?: string } = {},
): string => {
  let state = Object.fromEntries(Object.entries(at).filter(([, v]) => v))
  return '/new' + (Object.keys(state).length ? querySearch('', state) : '')
}

/** Every line in the sidebar: home, new, the destinations, the schema. New is
 * offered only where the page can write. */
export let places = (
  home: Item,
  all: Item[],
  schema: boolean,
  configuration = false,
  writes = true,
): Item[] => [
  home,
  ...writes ? [{ href: newPath(), label: 'New', icon: Plus }] : [],
  ...all,
  ...schema ? [{ href: schemaPath, label: 'Schema', icon: Database }] : [],
  ...configuration
    ? [{ href: configPath, label: 'Configuration', icon: Settings }]
    : [],
]

/** The sidebar line an address lights: its own, or none for a search. */
export let placeAt = (at: string, all: Item[]): Item | undefined => {
  let url = new URL(at, 'http://x')
  if (url.pathname == '/' && url.search) return undefined
  return all.find((p) => p.href == url.pathname)
}
