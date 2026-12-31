// The platform's own zone, kept a second time at Bunny. The nameservers its
// customers' domains name are names in that zone (ns1.yaks.app), so losing the
// provider that holds it would take their domains down with ours. With the copy
// there, naming Bunny's nameservers at our registrar brings the names back.
//
// The copy is not a `domain_zone`: those are domains people connected, which
// the sweeps attach sites to and remove.
import { NAMESERVERS, provider as bunny } from '@yaks/bunny/zones'
import { provider as cloudflare } from '@yaks/cloudflare/zones'
import type { Rec } from '@yaks/domains'
import { plain, type Resolve } from '@yaks/domains/doh'
import { type Mirrored, mirrored } from '@yaks/domains/mirror'
import type { Zones } from '@yaks/domains/zone'
import { apex } from '@yaks/platform/host'
import { observer } from '@yaks/workerd/defects'
import { lookup } from './domains.ts'
import type { DomainsHost } from './domains-host.ts'

/** The addresses each of `names` answers with: those of the provider's
 * nameserver in the same place in `at`. */
export let addressed = async (
  resolve: Resolve,
  names: string[],
  at: string[],
): Promise<Rec[]> =>
  (await Promise.all(
    names.flatMap((name, i) =>
      (['A', 'AAAA'] as const).map(async (type) => {
        let number = type == 'A' ? 1 : 28
        let found = ((await resolve(at[i], type)).Answer ?? [])
          .filter((a) => a.type == number)
        if (type == 'A' && !found.length) {
          throw new Error(`DNS gave no address for ${at[i]}`)
        }
        return found.map(({ data }): Rec => ({
          type,
          name: plain(name),
          content: data,
          proxied: false,
        }))
      })
    ),
  )).flat()

/** Put the nameservers' addresses in the zone `id` that `from` holds for
 * `domain`, then bring `to`'s copy of it up to date. */
export let stoodBy = async (
  { from, id, to, domain, addresses }: {
    from: Pick<Zones, 'list' | 'write'>
    id: string
    to: Parameters<typeof mirrored>[0]
    domain: string
    addresses: Rec[]
  },
): Promise<Mirrored> => {
  await from.write(id, addresses)
  return await mirrored(to, domain, await from.list(id))
}

/** Keep the copy of the platform's zone, where its nameservers are names in
 * that zone and it has the keys to both providers. */
export let standby = async (env: DomainsHost): Promise<Mirrored | null> => {
  let domain = plain(apex(env))
  let names = (env.DNS_NAMESERVERS ?? '').split(',').map(plain).filter(Boolean)
  if (names.length != 2 || !names.every((n) => n.endsWith(`.${domain}`))) {
    return null
  }
  let key = await env.bunnyKey()
  if (!key || !env.CF_ZONE || !env.CF_DNS_TOKEN) return null
  let resolve: Resolve = (name, type) => lookup(env, name, type)
  return await stoodBy({
    from: cloudflare({
      account: env.CF_ACCOUNT ?? '',
      token: env.CF_DNS_TOKEN,
      api: env.HOSTNAMES_API,
    }),
    id: env.CF_ZONE,
    to: bunny({
      key,
      nameservers: names as [string, string],
      resolve,
      soa: env.DNS_CONTACT,
      api: env.BUNNY_API,
      observe: observer(),
      clock: env.CLOCK,
    }),
    domain,
    addresses: await addressed(resolve, names, NAMESERVERS),
  })
}
