// Records the platform writes in its own zone (CF_ZONE, the yaks.app zone),
// by @yaks/cloudflare/zones. A space's subdomain takes mail by records
// written here (space-mail.ts, D-415); a person's own domain is theirs to
// write (domains.ts).
//
// The token is the platform's own (CF_DNS_TOKEN, `wrangler secret put`):
// Zone → DNS → Edit on the yaks.app zone, and nothing else.
import {
  unwritten as removed,
  written as wrote,
  type Zone as Held,
  type ZoneRecord,
} from '@yaks/cloudflare/zones'
import type { Env } from './env.ts'
import { caught } from '@yaks/workerd/defects'

export type Zone = Pick<Env, 'CF_ZONE' | 'CF_DNS_TOKEN' | 'HOSTNAMES_API'>

/** Why no record can be written in the zone yet, or nothing when one can. */
export let zoneWaiting = (env: Zone) =>
  !env.CF_ZONE
    ? 'Mail’s DNS is not connected on this platform yet.'
    : !env.CF_DNS_TOKEN
    ? 'Mail’s DNS is waiting for its key on this platform.'
    : undefined

let held = (env: Zone): Held => {
  let waiting = zoneWaiting(env)
  if (waiting) {
    caught(
      new Error(
        `${
          !env.CF_ZONE ? 'CF_ZONE' : 'CF_DNS_TOKEN'
        } is not set on this platform`,
      ),
      { request: 'mail DNS' },
    )
    throw new Error(waiting)
  }
  return {
    zone: env.CF_ZONE!,
    token: env.CF_DNS_TOKEN!,
    api: env.HOSTNAMES_API,
  }
}

/** Write each record that is not already in the platform's zone. */
export let written = async (env: Zone, records: ZoneRecord[]) =>
  await wrote(held(env), records)

/** Remove each record that is in the platform's zone. */
export let unwritten = async (env: Zone, records: ZoneRecord[]) =>
  await removed(held(env), records)
