// `place_find`: where a place is, for a map that will show it. A geocoder is
// asked once (./lookup.ts) and its answer kept as a `geocode` row in the graph
// the host lends, so the same words never reach it twice. Whoever writes a
// page looks the place up and writes the point into it; a page never calls a
// geocoder (D-482).
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { type Built, line } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import type { Options } from '@yaks/outside'
import { type Geocode, geocodeEid, lookup, type Lookups } from './lookup.ts'
import { GEOCODERS } from './providers.ts'

let GEOCODER = GEOCODERS.nominatim

/** What a host lends the place tools, as their `reach` option. */
export type Places = {
  /** Admit the caller to the space the call names, or refuse them. */
  space: (args: Comp) => Promise<unknown>
  /** Where every answer is kept, shared by every caller. */
  directory: {
    query: (q: Built) => Promise<Bundle[]>
    apply: (bundles: Bundle[]) => Promise<unknown>
  }
  /** The clock and observer of a call to an outside service. */
  outside?: () => Pick<Options, 'clock' | 'observe'>
}

let kept = (
  { directory: { query, apply }, outside }: Places,
): Lookups => ({
  ...outside?.(),
  read: async (provider, words) => {
    let eid = geocodeEid(provider, words)
    let [row] = await query(line`.entity.eid=${eid}&.geocode`)
    return (row?.geocode as Geocode | undefined) ?? null
  },
  keep: async (answer) => {
    await apply([{
      entity: { eid: geocodeEid(answer.provider, answer.query) },
      geocode: answer,
    }])
  },
  fetch: (req) => fetch(req),
})

/** An answer in words: the point, in the order `<Place at>` takes it, and the
 * credit the geocoder asks for.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { said } from '@yaks/maps/tools'
 * assertEquals(
 *   said({ provider: 'nominatim', query: 'x', lat: 1.3, lng: 32.4, address: 'X', at: '' }),
 *   'X\nlat 1.3, lng 32.4: <Place at={[32.4, 1.3]} />\n' +
 *     'Data © OpenStreetMap contributors, ODbL 1.0. https://osm.org/copyright',
 * )
 * ```
 */
export let said = (g: Geocode): string =>
  g.lat == null || g.lng == null
    ? `${GEOCODER.title} found nothing for "${g.query}". Try the town and ` +
      'country, or a street address.'
    : `${g.address}\nlat ${g.lat}, lng ${g.lng}: ` +
      `<Place at={[${g.lng}, ${g.lat}]} />\n${GEOCODER.attribution}`

/** The implementation of the tool ./vocab.json declares. */
export let runs = (_host: unknown, { reach }: { reach: Places }): Runs => ({
  place_find: async (call) => {
    let args = argsOf(call)
    await reach.space(args)
    let query = String(args.query ?? '').trim()
    if (!query) throw refuse('arguments', 'query: say which place to find')
    let lang = String(args.lang ?? '').trim() || 'en'
    let answer = await lookup(GEOCODER, query, kept(reach), lang)
    return [{ entity: { eid: '$said' }, content: { body: said(answer) } }]
  },
})
