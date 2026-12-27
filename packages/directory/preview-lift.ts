// The preview marks a verified hostname lifts: a space or app rebuilt from a
// site stays marked until somebody shows they hold that site's domain.
import type { Bundle, Comp } from '@yaks/graph'
import { type Built, line } from '@yaks/query'
import { idOf } from './directory.ts'

/**
 * Whether verifying `host` on a space shows the person holds `site`: it is
 * the site's own host, or a name under it, `www.` aside. Verifying needs a
 * record at that name (domains.ts `ownership`) or the domain's nameservers,
 * which only whoever holds the site's domain can change.
 *
 * ```ts
 * import { assert } from '@std/assert'
 * import { claims } from '@yaks/directory/preview-lift'
 * let site = 'https://www.grace.example/visit'
 * assert(claims(site, 'grace.example'))
 * assert(claims(site, 'www.grace.example'))
 * assert(claims(site, 'new.grace.example'))
 * assert(!claims(site, 'grace.example.com'))
 * assert(!claims(site, 'notgrace.example'))
 * assert(!claims('https://grace.example/', 'example'))
 * ```
 */
export let claims = (site: string, host: string): boolean => {
  let own = (URL.parse(site)?.hostname ?? '').replace(/^www\./, '')
  return !!own && (host == own || host.endsWith('.' + own))
}

/**
 * What verifying `row`'s hostname lifts: the space it serves (or whose app
 * it serves) and that space's apps, where they are previews of a site the
 * hostname `claims`. The marks go in the write that stamps it verified.
 */
export let unveiled = async (
  read: (q: Built) => Promise<Bundle[]>,
  row: { name: string; serves: string | null },
): Promise<Bundle[]> => {
  if (!row.serves) return []
  let [served] = await read(line`.entity.eid=${row.serves}&?space&?app`)
  let space = served?.app
    ? idOf((served.app as Comp).space as string)
    : served?.space
    ? row.serves
    : null
  if (!space) return []
  let rows = await read(
    line`(.entity.eid=${space}&.preview)|(.app.space=${space}&.preview)`,
  )
  return rows
    .filter((r) => claims(String((r.preview as Comp).site ?? ''), row.name))
    .map((r) => ({ entity: { eid: r.entity.eid }, preview: null }))
}
