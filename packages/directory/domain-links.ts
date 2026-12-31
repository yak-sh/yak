// The links that have a domain's own DNS provider add our records, once its
// owner approves them there (@yaks/domains/connect).
import { afresh, type Recall } from '@yaks/api/recall'
import { provider as cloudflare } from '@yaks/cloudflare/zones'
import { plain } from '@yaks/domains/doh'
import {
  keyRecords,
  type Links,
  links,
  type Listed,
  offers,
  signingKey,
} from '@yaks/domains/connect'
import { sentOnce } from '@yaks/outside/http'
import { apex } from '@yaks/platform/host'
import { caught } from '@yaks/workerd/defects'
import { lookup, zoneOf } from './domains.ts'
import type { DomainsHost } from './domains-host.ts'

/** The links for the records `listed` for `domain`, or undefined where its DNS
 * provider can add none of them. The list stays either way, so nothing here
 * fails its caller. */
export let linksOf = async (
  env: DomainsHost,
  domain: string,
  listed: Listed,
  recall: Recall = afresh,
): Promise<Links | undefined> => {
  if (!listed.records.some((r) => !r.arrived)) return
  let pem = await env.domainConnectKey()
  if (!pem) return
  // The provider's address comes from the customer's DNS, so how it fares is no
  // outage of ours to observe or report.
  let send = sentOnce('domain connect', env.SITE_FETCH ?? fetch)
  let found = await recall(`connect:${domain}`, async () => {
    try {
      let zone = (await zoneOf(env, domain))?.zone
      if (!zone) return null
      let can = await offers({
        resolve: async (name) =>
          ((await lookup(env, name, 'TXT')).Answer ?? [])
            .filter((a) => a.type == 16).map((a) => a.data),
        fetch: (url) => send(url, { signal: AbortSignal.timeout(3000) }),
      }, zone)
      return can && { zone, can }
    } catch {
      return null
    }
  })
  if (!found) return
  try {
    let key = await signingKey(pem)
    return await links(found.can, key, found.zone, domain, listed)
  } catch (error) {
    caught(error, { request: 'sign a domain connect link', hostname: domain })
  }
}

/** Publish the public half of the signing key in the platform's own zone, where
 * a DNS provider reads it to check a link, and take out a former key's. */
export let publishKey = async (env: DomainsHost): Promise<void> => {
  let pem = await env.domainConnectKey()
  if (!pem || !env.CF_ZONE || !env.CF_DNS_TOKEN) return
  let zones = cloudflare({
    account: env.CF_ACCOUNT ?? '',
    token: env.CF_DNS_TOKEN,
    api: env.HOSTNAMES_API,
  })
  let records = await keyRecords(pem, plain(apex(env)))
  let bare = (s: string) => s.replace(/^"|"$/g, '')
  let old = (await zones.list(env.CF_ZONE)).filter((r) =>
    r.type == 'TXT' && plain(r.name) == records[0].name &&
    !records.some((k) => k.content == bare(r.content))
  )
  if (old.length) await zones.unwrite(env.CF_ZONE, old)
  await zones.write(env.CF_ZONE, records)
}
