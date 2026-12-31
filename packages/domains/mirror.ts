/**
 * A standby copy of a zone at a second DNS provider, so a domain whose first
 * provider is lost is moved by naming other nameservers at its registrar.
 *
 * The copy is written only while nothing answers from it. Once the domain
 * names its nameservers it is the zone people edit, and is left alone.
 *
 * @module
 */
import { plain, unquoted } from './doh.ts'
import type { Rec } from './mod.ts'
import type { Zones } from './zone.ts'

/** What bringing a copy up to date came to. */
export type Mirrored = {
  /** whether the domain uses the copy, which is then never written */
  live: boolean
  wrote: Rec[]
  removed: Rec[]
}

// Two providers say one record differently: case, the root's dot, quotes.
let key = (r: Rec): string =>
  [
    r.type,
    plain(r.name),
    r.type == 'TXT'
      ? unquoted(r.content)
      : r.type == 'CAA'
      ? r.content
      : plain(r.content),
    r.type == 'MX' ? r.priority ?? 0 : '',
  ].join(' ')

// A record as any provider takes it. A TTL of 1 is Cloudflare's "automatic",
// and only Cloudflare can proxy.
let portable = ({ proxied: _, ttl, ...r }: Rec): Rec => ({
  ...r,
  ...ttl != null && ttl > 1 ? { ttl } : {},
})

/** Bring `to`'s zone for `name` to exactly `records`, making it where there is
 * none. The domain's own NS and SOA records are each provider's to say, so they
 * are not copied. A record the provider refuses doesn't stop the others: they
 * are written, then the refusals are thrown together. */
export let mirrored = async (
  to: Pick<Zones, 'standing' | 'make' | 'list' | 'write' | 'unwrite'>,
  name: string,
  records: Rec[],
): Promise<Mirrored> => {
  let domain = plain(name)
  // A read that found nothing is no reason to empty the copy.
  if (!records.length) throw new Error(`no records of ${domain} to copy`)
  let had = await to.standing(domain)
  let zone = had?.nameservers.length ? had : await to.make(domain)
  if ('held' in zone) {
    throw new Error(`another account holds the zone of ${domain}`)
  }
  if (zone.active) return { live: true, wrote: [], removed: [] }
  let wanted = new Map(
    records
      .filter((r) =>
        !(['NS', 'SOA'].includes(r.type) && plain(r.name) == domain)
      )
      .map((r) => [key(r), portable(r)]),
  )
  let held = new Map((await to.list(zone.id)).map((r) => [key(r), r]))
  let removed = [...held].filter(([k]) => !wanted.has(k)).map(([, r]) => r)
  let missing = [...wanted].filter(([k]) => !held.has(k)).map(([, r]) => r)
  // The old goes first: a CNAME is refused beside the one it replaces.
  if (removed.length) await to.unwrite(zone.id, removed)
  let wrote: Rec[] = [], refused: unknown[] = []
  for (let r of missing) {
    try {
      await to.write(zone.id, [r])
      wrote.push(r)
    } catch (error) {
      refused.push(error)
    }
  }
  if (refused.length) {
    throw new AggregateError(
      refused,
      `${refused.length} of ${wanted.size} records of ${domain} were not copied`,
    )
  }
  return { live: false, wrote, removed }
}
