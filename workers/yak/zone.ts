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

export type Zone = Pick<Env, 'CF_ZONE' | 'CF_DNS_TOKEN' | 'HOSTNAMES_API'>

/** Why no record can be written in the zone yet, or nothing when one can. */
export let zoneWaiting = (env: Zone) =>
  !env.CF_ZONE
    ? 'the platform does not know its Cloudflare zone (CF_ZONE)'
    : !env.CF_DNS_TOKEN
    ? 'waiting for credentials: records in the zone need CF_DNS_TOKEN ' +
      '(Zone → DNS → Edit)'
    : undefined

let held = (env: Zone): Held => {
  let waiting = zoneWaiting(env)
  if (waiting) throw new Error(waiting)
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
