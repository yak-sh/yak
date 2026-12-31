/**
 * What a space's Settings and Domains pages (./space-pages-view.ts) and its
 * Trash (@yaks/directory/trash-view) are drawn from, as the tab's page graph holds it (D-475 step 5), and what
 * they write there:
 *
 * - `spaceSettings{space, slug, title, home, byline, badge, paying, included,
 *   logo}`: the space's name and address, the app its address opens, its
 *   branding settings, its plan's domain eligibility, and its logo.
 * - `ownedDomain{space, rank, name, …, stage, records}`: each domain the
 *   space holds or ordered, as its Domains page lists it
 *   (@yaks/domains/pages `Domain`), with the DNS records left to add until it
 *   serves.
 * - `binned{space, rank, item, kind, name, monthly}`: each app, domain and
 *   phone number in its trash.
 *
 * The directory answers each as a read of the person, for a space they own
 * (graph.ts `/person/ws`). The apps a page names are the side's
 * (./side-rows.ts `sideApps`).
 *
 * A domain search's offers are no store's: one row, `domainSearch{asked,
 * query, offers, error}`, answers `domainOffers(query)`, read from
 * the registrar by the page graph's door. So are the domains suggested for a
 * space from its name and its apps': one row, `domainSuggest{space, offers,
 * error}`, answers `domainSuggestions(space)`, read for its owner.
 *
 * The page writes through the graph: a `spaceSettings` row naming the space
 * and what it changes (`logo: null` takes the logo off), and the acts
 * `appFrontPage{space, app, home}`, `restoreBinned{space, item}`,
 * `pointDomain{space, name, destination}`,
 * `emailDomain{space, name, use, on}` (sending or receiving, on or off),
 * `chooseDomain{space, name}`, `offerDomain{space, name, to}`,
 * `attachDomain{space, name, destination}` (a domain the person already
 * owns). The door does each as the person and answers what it came to, with
 * `said` where a sentence says it. A tab drawn before a waiting domain's
 * checks moved to the sweep (@yaks/domains/sweep) still sends
 * `checkDomain{space}` on a timer, which is answered with nothing.
 *
 * @module
 */
import type { DomainAccount } from '@yaks/domains/pages'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { VocabDoc } from '@yaks/vocab'
import type { Domain, DomainOffer } from '@yaks/domains/pages'
import spacePagesJson from './vocab/space-pages.vocab.json' with {
  type: 'json',
}

/** A space as its Settings page says it. */
export type SpaceSettings = {
  slug: string
  title: string
  /** The slug of the app its address opens, or '' for the dashboard. */
  home: string
  publicName?: boolean
  byline: boolean
  badge?: boolean
  faceRecognition?: boolean
  paying: boolean
  /** Whether its plan includes buying and attaching domains. */
  included: boolean
  logo?: string
}

/** What a write of a space's settings changes; `logo: null` takes it off. */
export type SettingsWrite =
  & Partial<
    Pick<
      SpaceSettings,
      | 'slug'
      | 'title'
      | 'home'
      | 'byline'
      | 'badge'
      | 'faceRecognition'
      | 'publicName'
    >
  >
  & { logo?: null }

/** Set or clear this app as its space's front page. */
export type AppFrontPage = { space: string; app: string; home: boolean }

/** An app, a domain or a phone number in a space's trash. */
export type Binned = {
  item: string
  kind: 'app' | 'domain' | 'number'
  name: string
  /** What a number still costs a month. */
  monthly?: string
  /** The date it is erased, as a person reads it; absent, it is kept. */
  goes?: string
}

/** A page's query line for one space, and the space a line asks about. */
type Line = {
  of: (eid: string) => string
  space: (asked: string) => string | undefined
}

let line = (word: string): Line => {
  let at = `.${word}.space=`
  return {
    of: (eid) => at + eid,
    space: (asked) => asked.startsWith(at) ? asked.slice(at.length) : undefined,
  }
}

let settings: Line = line('spaceSettings')
let trash: Line = line('binned')
let domains: Line = line('ownedDomain')

/** The settings of the space `eid`. */
export let spaceSettings: (eid: string) => string = settings.of

/** The trash of the space `eid`. */
export let spaceTrash = trash.of

/** The domains of the space `eid`. */
export let spaceDomains = domains.of

/** What a line of a space's pages asks: which page of which space;
 * undefined for another line. */
export let spaceLine = (
  asked: string,
): { page: 'settings' | 'trash' | 'domains'; space: string } | undefined => {
  let s = settings.space(asked)
  if (s) return { page: 'settings', space: s }
  let t = trash.space(asked)
  if (t) return { page: 'trash', space: t }
  let d = domains.space(asked)
  return d ? { page: 'domains', space: d } : undefined
}

let OFFERS = '.domainSearch.asked='

// A search as a line's value: the hex of its UTF-8, which no query word
// reads as anything but letters and digits.
let hex = (text: string) =>
  [...new TextEncoder().encode(text)]
    .map((b) => b.toString(16).padStart(2, '0')).join('')
let unhex = (code: string) =>
  new TextDecoder().decode(
    new Uint8Array(code.match(/../g)?.map((b) => parseInt(b, 16)) ?? []),
  )

/** The domains offered for `query`, read from the registrar. */
export let domainOffers = (query: string): string => OFFERS + hex(query)

/** What a `domainOffers` line searches for, or undefined for another line. */
export let offersQuery = (asked: string): string | undefined =>
  asked.startsWith(OFFERS) &&
    /^(?:[0-9a-f]{2})+$/.test(asked.slice(OFFERS.length))
    ? unhex(asked.slice(OFFERS.length))
    : undefined

let SUGGESTED = '.domainSuggest.space='

/** The domains suggested for the space `eid`, read from the registrar. */
export let domainSuggestions = (eid: string): string => SUGGESTED + eid

/** The space a `domainSuggestions` line asks of, or undefined for another
 * line. */
export let suggestedSpace = (asked: string): string | undefined =>
  asked.startsWith(SUGGESTED) ? asked.slice(SUGGESTED.length) : undefined

let ACCOUNTS = '.domainAccounts.space='

/** The registrar accounts the space `eid` connected and the domains in them,
 * read from each registrar. */
export let domainAccounts = (eid: string): string => ACCOUNTS + eid

/** The space a `domainAccounts` line asks of, or undefined for another line. */
export let accountsSpace = (asked: string): string | undefined =>
  asked.startsWith(ACCOUNTS) ? asked.slice(ACCOUNTS.length) : undefined

/** The accounts the space `space` connected, as its row. */
export let accountRows = (
  space: string,
  accounts: DomainAccount[],
): Bundle[] => [{
  entity: { eid: derivedEid(`domainAccounts|${space}`) },
  domainAccounts: { space, accounts },
}]

/** The accounts `rows` hold; none until they are in. */
export let accountsOf = (rows: Bundle[]): DomainAccount[] =>
  (rows.find((r) => r.domainAccounts)?.domainAccounts as
    | { accounts: DomainAccount[] }
    | undefined)?.accounts ?? []

export let spacePagesWords: VocabDoc = spacePagesJson as VocabDoc

// A property the row has no word on is left out, as the graph keeps it.
let drop = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined && v !== null),
  ) as T

/** The eid of the settings row of the space `space`. */
export let settingsEid = (space: string): string =>
  derivedEid(`spaceSettings|${space}`)

/** The settings of the space `space`, as a row. */
export let settingsRow = (space: string, s: SpaceSettings): Bundle => ({
  entity: { eid: settingsEid(space) },
  spaceSettings: drop({ space, ...s }),
})

/** The domains of the space `space`, as rows, in the order listed. */
export let domainRows = (space: string, all: Domain[]): Bundle[] =>
  all.map((d, rank) => ({
    entity: { eid: derivedEid(`ownedDomain|${space}|${d.name}`) },
    ownedDomain: drop({ space, rank, ...d }),
  }))

/** The trash of the space `space`, as rows, in the order listed. */
export let binnedRows = (space: string, all: Binned[]): Bundle[] =>
  all.map((b, rank) => ({
    entity: { eid: derivedEid(`binned|${space}|${b.item}`) },
    binned: drop({ space, rank, ...b }),
  }))

/** What a search for `query` came to, as its row: its offers, or none and
 * why. */
export let offerRows = (
  query: string,
  offers: DomainOffer[],
  error?: string,
): Bundle[] => [{
  entity: { eid: derivedEid(`domainSearch|${query}`) },
  domainSearch: drop({
    asked: hex(query),
    query,
    offers: offers.map((o) => drop(o)),
    error,
  }),
}]

/** The domains suggested for the space `space`, as its row: its offers, or
 * none and why. */
export let suggestionRows = (
  space: string,
  offers: DomainOffer[],
  error?: string,
): Bundle[] => [{
  entity: { eid: derivedEid(`domainSuggest|${space}`) },
  domainSuggest: drop({ space, offers: offers.map((o) => drop(o)), error }),
}]

let ranked = <T extends { rank: number }>(rows: Bundle[], comp: string) =>
  rows.flatMap((r) => r[comp] ? [r[comp] as T] : [])
    .sort((a, b) => a.rank - b.rank)

/** The settings `rows` hold, if any. */
export let settingsOf = (rows: Bundle[]): SpaceSettings | undefined => {
  let row = rows.find((r) => r.spaceSettings)?.spaceSettings as
    | (SpaceSettings & { space: string })
    | undefined
  if (!row) return undefined
  let { space: _, ...s } = row
  return s
}

/** The domains `rows` hold, in the order listed. */
export let domainsOf = (rows: Bundle[]): Domain[] =>
  ranked<Domain & { space: string; rank: number }>(rows, 'ownedDomain')
    .map(({ space: _, rank: _r, ...d }) => d)

/** The trash `rows` hold, in the order listed. */
export let binnedOf = (rows: Bundle[]): Binned[] =>
  ranked<Binned & { space: string; rank: number }>(rows, 'binned')
    .map(({ space: _, rank: _r, ...b }) => b)

/** What a search `rows` answer came to: its offers, or why there are none;
 * undefined until it answered. */
export let offersOf = (
  rows: Bundle[],
): { found: DomainOffer[]; error?: string } | undefined => {
  let search = rows.find((r) => r.domainSearch)?.domainSearch as
    | { offers: DomainOffer[]; error?: string }
    | undefined
  return search && { found: search.offers, error: search.error }
}

/** What the suggestions `rows` hold came to: their offers, or why there are
 * none; undefined until they are in. */
export let suggestionsOf = (
  rows: Bundle[],
): { found: DomainOffer[]; error?: string } | undefined => {
  let row = rows.find((r) => r.domainSuggest)?.domainSuggest as
    | { offers: DomainOffer[]; error?: string }
    | undefined
  return row && { found: row.offers, error: row.error }
}

let WRITES = [
  'spaceSettings',
  'appFrontPage',
  'restoreBinned',
  'pointDomain',
  'emailDomain',
  'editDomainDns',
  'chooseDomain',
  'offerDomain',
  'attachDomain',
  'checkDomain',
]

/** The space `bundles` write to, when each is a write of one space's pages;
 * else undefined. */
export let spaceWrite = (bundles: Bundle[]): string | undefined => {
  let spaces = new Set(
    bundles.map((b) => {
      let word = WRITES.find((w) => w in b)
      return word && (b[word] as { space?: string }).space
    }),
  )
  let [space] = spaces
  return bundles.length && spaces.size == 1 && space ? space : undefined
}

export let CLEAR_FACE_TEMPLATES = 'clear_face_templates'
