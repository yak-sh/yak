/**
 * What a domain's registry says of it, by RDAP (RFC 9083): the nameservers it
 * names now and the registrar. A DNS server can go on answering the nameservers
 * from before a switch for a day or two, where the registry knows at once.
 *
 * IANA lists which registry answers for each ending, `.com` and the like. Some
 * have none (`.io`, `.co`, `.us` and `.de` on 2027-01-02), and DNS is then all
 * there is to go by.
 *
 * @module
 */
import type { Options } from '@yaks/outside'
import { backoff, http } from '@yaks/outside/http'
import { plain } from './doh.ts'

/** A domain as its registry holds it. */
export type Registered = { nameservers: string[]; registrar?: string }

/** Asks a domain's registry, answering undefined where the registry has no
 * RDAP or does not know the domain. */
export type Registry = (domain: string) => Promise<Registered | undefined>

/** Where IANA lists each ending's registry. */
export let IANA = 'https://data.iana.org/rdap/dns.json'

type Services = [string[], string[]][]

// IANA's list, by the address it came from, kept a day.
let lists = new Map<string, { at: number; services: Services }>()
let DAY = 86_400_000

type Entity = { roles?: string[]; vcardArray?: [string, unknown[][]] }
type Domain = { nameservers?: { ldhName?: string }[]; entities?: Entity[] }

/** A registry's RDAP answer, read.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(registered({ nameservers: [{ ldhName: 'NS1.B.NET' }] }), {
 *   nameservers: ['ns1.b.net'],
 * })
 * ```
 */
export let registered = (said: Domain): Registered => {
  let registrar = said.entities?.find((e) => e.roles?.includes('registrar'))
    ?.vcardArray?.[1]?.find((line) => line[0] == 'fn')?.[3]
  return {
    nameservers: (said.nameservers ?? []).flatMap((n) =>
      n.ldhName ? [plain(n.ldhName)] : []
    ),
    ...typeof registrar == 'string' && registrar ? { registrar } : {},
  }
}

/** A `Registry` asked through `fetch`, its list of registries read from
 * `list`. */
export let rdap = (
  fetch: (url: string, init: RequestInit) => Promise<Response>,
  list: string = IANA,
  options: Pick<Options, 'observe' | 'clock'> = {},
): Registry => {
  let ask = async <T>(name: string, url: string): Promise<T | undefined> => {
    let r = await http(
      {
        service: 'rdap',
        name,
        replay: { kind: 'idempotent' },
        ...backoff([300]),
      },
      (signal) =>
        fetch(url, {
          headers: { accept: 'application/rdap+json, application/json' },
          signal,
        }),
      { timeout: 4_000, ...options },
    )
    if (r.ok) return await r.json()
    await r.body?.cancel()
    if (r.status == 404) return undefined
    throw new Error(`rdap: ${url} answered ${r.status}`)
  }
  let services = async (): Promise<Services> => {
    let now = options.clock?.now() ?? Date.now()
    let had = lists.get(list)
    if (had && now - had.at < DAY) return had.services
    let read = await ask<{ services: Services }>('list', list)
    let services = read?.services ?? []
    if (services.length) lists.set(list, { at: now, services })
    return services
  }
  return async (domain) => {
    let name = plain(domain)
    let ending = name.split('.').at(-1)!
    let base = (await services()).find(([endings]) => endings.includes(ending))
      ?.[1].find((url) => url.startsWith('https:'))
    if (!base) return undefined
    let said = await ask<Domain>(
      'domain',
      `${base.replace(/\/?$/, '/')}domain/${name}`,
    )
    return said && registered(said)
  }
}
