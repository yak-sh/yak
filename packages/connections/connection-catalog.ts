import { catalogIcon, storedIcon } from './integration-icons.ts'
// The catalog the connections page offers (@yaks/connections `catalogue`):
// the built integrations, and every service Nango lists that a connection
// here can use. The person sees each service, never who brokers it.
//
// Nango's list is data: asked of the broker (its `catalog`), kept in the
// bucket for every isolate to read, and held by each isolate once read. One
// older than a day is asked again behind the answer, so no page waits on the
// broker but the first one after nothing was kept. A search is of the list in
// memory, so it costs no read at all.
//
// A service is only an offer until someone connects it (`adopting`): the
// broker is made ready to sign people in to it, its logo fetched, and it is
// written as a built integration, which every verb then treats like any
// other. A service the broker refuses to make ready (Nango has no app of its
// own with it) is closed: kept beside the list, and offered no more.
//
// A card's logo is the broker's image, served through our own door
// (`logoDoor`) so the page names only yaks.app and loads nothing from
// anywhere else. An image is kept in the bucket once it is fetched, and only
// an SVG document is: a broker's address can answer a web page (Nango's CDN
// does for a logo it lost), so each address it is kept at is tried in turn,
// and a service none answers for wears its initial until one does.

import {
  adopted,
  BrokerError,
  brokerOf,
  catalogHeld,
  type CatalogKept,
  catalogKey,
  catalogue,
  exampleLogo,
  INTEGRATION,
  type Integration,
  integrationEid,
  isSvg,
  keyGuide,
  keyHelp,
  type Listed,
  type Listing,
  logoSources,
  type Offer,
  seeds,
} from './mod.ts'
import { type Bucket, patient } from '@yaks/blob'
import { LOGOS } from '@yaks/platform/routes'
import {
  background,
  caught,
  invocationKey,
  observer,
} from '@yaks/workerd/defects'
import { sentOnce } from '@yaks/outside/http'
import { apart, elapsed } from '@yaks/workerd/hops'
import { running } from '@yaks/workerd/worker-version'
import { singleFlight, within } from '@yaks/fp'
import { listingIn, type ListingQuery } from './integrations.ts'
import type { Directory } from './connection-reads.ts'
import { refuse } from '@yaks/tools/arguments'
import { vaulted, type Vaulting, vaultOf } from './vault.ts'
import { KERNEL, type Meta } from '@yaks/store/meta'

/** What the catalog takes from a host: the bucket its list and logos are kept
 * in, its vault, and the directory binding its rows are held by. */
export type CatalogEnv = Vaulting & { BLOBS: Bucket; DIRECTORY?: object }

let inFlight = singleFlight(invocationKey, background)

/** The broker whose catalog is offered. */
export let BROKER: string = 'nango'

// Where the list and its logos are kept, how long the list stands before it
// is asked again, the most of a logo the bucket keeps, and the most an
// integration's row does (a bigger one is drawn from the door).
let KEPT = `platform/catalog/${BROKER}.json`
let LOGOS_KEPT = `platform/catalog/${BROKER}/logos/`
let DAY = 86_400_000
let LOGO_ROOM = 1_000_000
let ROW_ROOM = 100_000

/** The broker's list as it was kept: when it was asked, what it listed, and
 * the services it refused to make ready. */
export type Kept = {
  at: number
  listings: Listing[]
  closed: string[]
  v?: number
}

// What a kept list is read as: one kept by an older reading of the broker is
// asked again.
let VERSION = 3

// This isolate's copy for each bucket it is kept in, and when a refresh of a
// stale one began: values, never a read's promise, which settles only in the
// request that made it (@yaks/fp `Scope`).
let held = new WeakMap<object, Kept>()
let refreshing = new WeakMap<object, number>()
let REFRESHING = 60_000

let keep = async (env: CatalogEnv, kept: Kept) => {
  let text = JSON.stringify(kept)
  await patient(() => env.BLOBS.put(KEPT, text))
  held.set(env.BLOBS, kept)
  return kept
}

/** Keep `listings` as the broker's list, asked now: what a deploy without
 * the broker's key, or a test, offers. */
export let keepListings = (
  env: CatalogEnv,
  listings: Listing[],
): Promise<Kept> =>
  keep(env, { at: Date.now(), listings, closed: [], v: VERSION })

// The list asked of the broker and kept, or none while its key is not.
let asked = async (
  env: CatalogEnv,
  previous?: Kept,
): Promise<Kept | undefined> => {
  if (!vaulted(env)) return undefined
  let broker = await brokerOf(vaultOf(env), BROKER, undefined, observer())
  if (!broker) return undefined
  let listings = await broker.catalog()
  let latest = await stored(env)
  if (latest && fresh(latest)) return latest
  let closed = latest?.closed ?? previous?.closed ?? []
  return keep(env, { at: Date.now(), listings, closed, v: VERSION })
}

let stored = async (env: CatalogEnv): Promise<Kept | undefined> => {
  let b = await patient(() => env.BLOBS.get(KEPT))
  return b
    ? JSON.parse(new TextDecoder().decode(await b.arrayBuffer())) as Kept
    : undefined
}

let fresh = (kept: Kept | undefined) =>
  !!kept && kept.v == VERSION && Date.now() - kept.at <= DAY

// One read at a time in a request: a page drawn while it is under way waits
// on the same one (@yaks/workerd/shared).
let once = (env: CatalogEnv, read: () => Promise<Kept | undefined>) =>
  inFlight(held, env.BLOBS, () =>
    read().then((kept) => {
      if (kept) held.set(env.BLOBS, kept)
      return kept
    }))

let readKept = (env: CatalogEnv) => once(env, () => stored(env))

/** The broker's list: this isolate's copy, else the one kept, else asked of
 * the broker; none where its key is not kept or nothing could be read, which
 * is ours to hear about. */
export let listingsOf = async (env: CatalogEnv): Promise<Kept | undefined> => {
  if (!held.has(env.BLOBS)) {
    try {
      if (!await readKept(env)) await once(env, () => asked(env))
    } catch (e) {
      caught(e, { request: 'catalog' })
    }
  }
  let kept = held.get(env.BLOBS)
  let began = refreshing.get(env.BLOBS) ?? -Infinity
  if (kept && !fresh(kept) && Date.now() - began > REFRESHING) {
    refreshing.set(env.BLOBS, Date.now())
    background(
      once(env, async () => {
        let latest = await stored(env)
        return latest && fresh(latest)
          ? latest
          : await asked(env, latest ?? kept)
      }).then(
        () => void refreshing.delete(env.BLOBS),
        (e) => {
          refreshing.delete(env.BLOBS)
          caught(e, { request: 'catalog' })
        },
      ),
    )
  }
  return kept
}

// The host catalog this isolate holds, by the directory it was read from,
// read again only once it changed (@yaks/connections `catalogHeld`). A fresh
// isolate takes the one its place's cache keeps where the
// catalog has not moved since: reading the whole is a thousand integrations,
// which held a cold Connections page 650 ms (T-3901).
let catalogs = new WeakMap<object, ReturnType<typeof catalogHeld>>()
export let catalogOf = (env: CatalogEnv): ReturnType<typeof catalogHeld> => {
  let key = env.DIRECTORY ?? env
  let held = catalogs.get(key)
  if (!held) catalogs.set(key, held = catalogHeld(keptCatalog()))
  return held
}

// How long a fresh isolate waits on the cache before reading the whole: a
// match answers in milliseconds, but Cloudflare's Cache API now and then holds
// one for seconds (@yaks/workerd/cache `stored`).
let GLANCE = 500

// The catalog kept in this place's cache, each wait on
// it a `catalog_wait` (timing.ts). None where no deploy is named, as in a test
// kernel, or no cache is.
let keptCatalog = (): CatalogKept | undefined => {
  let deploy = running()?.id
  if (!deploy || typeof caches == 'undefined') return
  let key = new Request('https://yaks.app/_catalog/2')
  let shelf = () => caches.open('Catalog')
  return {
    get: () =>
      elapsed('catalog_wait', async () => {
        let found = await within(shelf().then((c) => c.match(key)), GLANCE)
        return found ? await found.json() : undefined
      }),
    put: (catalog) =>
      background(
        apart(() =>
          shelf().then((c) =>
            c.put(
              key,
              Response.json(catalog, {
                headers: { 'cache-control': 'public, max-age=86400' },
              }),
            )
          )
        ).catch((error) => caught(error, { request: 'catalog kept' })),
      ),
  }
}

/** The integration's written steps, or a link from the catalog for a key
 * integration that has none. */
export let instructionsOf = async (
  env: CatalogEnv,
  i?: Integration,
): Promise<string> =>
  keyHelp(i) ||
  (i && catalogKey(i)
    ? keyGuide(
      (await listingsOf(env))?.listings.find((l) => l.name == i.name),
    )
    : '')

/** Every offer, given the built integrations the directory holds. */
export let offersOf = async (
  env: CatalogEnv,
  built: Integration[],
): Promise<Offer[]> => {
  let kept = await listingsOf(env)
  let closed = new Set(kept?.closed ?? [])
  return catalogue(
    built.filter((i) => i.built || !closed.has(i.name)),
    (kept?.listings ?? []).filter((l) => !closed.has(l.name)),
    BROKER,
  )
}

/** The integration directory as a person can use it: each built
 * integration, each custom one its owner listed, and each described service
 * the catalog offers, so every one it lists can be added on a connections
 * page; with `words`, those holding every word (@yaks/connections
 * `listing`). */
export let integrationDirectory = async (
  env: CatalogEnv,
  dir: Pick<Directory, 'read'>,
  words?: ListingQuery,
): Promise<Listed[]> => {
  // The broker's list is read beside the directory's rows, not after them.
  let [all] = await Promise.all([
    listingIn(dir, words, catalogOf(env)),
    listingsOf(env),
  ])
  let offered = new Set((await offersOf(env, all)).map((o) => o.name))
  return all.filter((i) => i.built || i.owner || offered.has(i.name))
}

type Fetch = typeof fetch

// A body that is only another SVG's file name: a link, as GitHub serves a
// symbolic link in a repository (Nango's airtable-pat.svg says airtable.svg).
let LINK = /^[\w.-]+\.svg$/
let HOPS = 3

// The first of `sources` that answers an SVG document small enough to keep,
// a link followed up to `HOPS` times, or what each answered instead.
let fetched = async (sources: string[], fetcher: Fetch) => {
  let answers: string[] = []
  let ask = async (
    at: string,
    hops: number,
  ): Promise<string | undefined> => {
    let res = await sentOnce('logo', fetcher)(at, {
      signal: AbortSignal.timeout(5_000),
    })
    let text = res.ok ? (await res.text()).trim() : ''
    if (text.length <= LOGO_ROOM && isSvg(text)) return text
    if (hops && LINK.test(text)) return ask(new URL(text, at).href, hops - 1)
    answers.push(`${at}: ${res.status} ${res.headers.get('content-type')}`)
  }
  for (let at of sources.filter((at) => /^https:\/\//.test(at))) {
    try {
      let svg = await ask(at, HOPS)
      if (svg) return { svg }
    } catch (e) {
      answers.push(`${at}: ${e}`)
    }
  }
  return { answers }
}

/** A listing's logo as an SVG document: kept in the bucket, else fetched
 * from the first address that answers one and kept. None where it names no
 * logo, or none answered one, which is ours to hear about. */
export let logoOf = async (
  env: CatalogEnv,
  l: Pick<Listing, 'name' | 'logo'>,
  fetcher: Fetch = fetch,
): Promise<string | undefined> => {
  if (!l.logo) return undefined
  let key = LOGOS_KEPT + encodeURIComponent(l.name)
  try {
    let kept = await patient(() => env.BLOBS.get(key))
    if (kept) return new TextDecoder().decode(await kept.arrayBuffer())
  } catch (e) {
    caught(e, { request: 'catalog logo' })
  }
  let { svg, answers } = await fetched(logoSources(l.logo), fetcher)
  if (!svg) {
    caught(new Error('no address answered a catalog logo as an SVG'), {
      request: 'catalog logo',
      service: l.name,
      answers: answers?.join('; '),
    })
    return undefined
  }
  try {
    await patient(() => env.BLOBS.put(key, svg))
  } catch (e) {
    caught(e, { request: 'catalog logo' })
  }
  return svg
}

/**
 * The integration an offer named `name` is written as, once someone connects
 * it: the broker made ready for one it signs in to, its logo fetched, and the
 * row written by the host. Nothing for a name the catalog doesn't offer, or
 * one already an integration. A service the broker refuses is closed, and
 * the person told it can't be connected yet.
 */
export let adopting = async (
  env: CatalogEnv,
  graph: Pick<Meta, 'apply'>,
  offers: Offer[],
  name: string,
): Promise<Integration | undefined> => {
  let o = offers.find((o) => o.name == name && !o.built)
  if (!o) return undefined
  if (o.broker) {
    let broker = await brokerOf(
      vaultOf(env),
      o.broker.name,
      undefined,
      observer(),
    )
    if (!broker) {
      throw new Error(`no key is kept for the ${o.broker.name} broker`)
    }
    let kept = await listingsOf(env)
    let l = kept?.listings.find((l) => l.name == o.broker!.integration)
    try {
      await broker.enable(o.broker.integration, l?.connects ?? 'signin')
    } catch (e) {
      if (!(e instanceof BrokerError && e.refused)) throw e
      if (kept) await keep(env, { ...kept, closed: [...kept.closed, name] })
      throw refuse('integration', `${o.title} can't be connected yet.`)
    }
  }
  let svg = o.image ? await logoOf(env, { name, logo: o.image }) : undefined
  let i = adopted(o, svg && svg.length <= ROW_ROOM ? svg : undefined)
  await graph.apply([{
    entity: { eid: integrationEid(name) },
    [INTEGRATION]: i,
    // Refused, rather than written over, where one was made meanwhile.
    $was: { [INTEGRATION]: { built: null, owner: null } },
  }], KERNEL)
  return i
}

// The page refreshes the catalog. Its fan-out of images only reads it.
let logoListing = async (
  env: CatalogEnv,
  name: string,
): Promise<Listing | undefined> => {
  try {
    let kept = held.get(env.BLOBS)
    let listed = kept?.listings.find((l) => l.name == name)
    if (listed || fresh(kept)) return listed
    return (await readKept(env))?.listings.find((l) => l.name == name)
  } catch (e) {
    caught(e, { request: 'catalog logo', service: name })
  }
}

/** A card's logo from the shipped integrations or catalog, with an initial
 * when artwork is missing. Null for paths outside the logo door. */
export let logoDoor = async (
  env: CatalogEnv,
  path: string,
  fetcher: Fetch = fetch,
): Promise<Response | null> => {
  if (!path.startsWith(LOGOS)) return null
  let stored = await storedIcon(env.BLOBS, path)
  if (stored) return stored
  let name: string
  try {
    name = decodeURIComponent(path.slice(LOGOS.length))
  } catch {
    return new Response(null, { status: 404 })
  }
  if (!name || /[/\p{Cc}]/u.test(name)) {
    return new Response(null, { status: 404 })
  }
  let seed = seeds().find((i) => i.name == name)
  if (seed?.logo) return catalogIcon(seed.title || name, seed.logo)
  let listed = seed?.image ? undefined : await logoListing(env, name)
  let logo = seed?.image || listed?.logo || exampleLogo(name)
  let svg = logo ? await logoOf(env, { name, logo }, fetcher) : undefined
  return catalogIcon(seed?.title || listed?.title || name, svg)
}
