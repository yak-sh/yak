// Cloudflare for SaaS custom hostnames on one zone: a person's own domain
// served by the zone's fallback origin, and a plain reading of how far its
// provisioning has come. `steps` joins the ownership check to Cloudflare's
// verdicts (the records the person added, the hostname Cloudflare accepted
// and the certificate it issued), so an agent walking a person through their
// registrar can say "your CNAME hasn't arrived yet" instead of "it's still
// pending". A word never seen before falls through as `waiting` carrying that
// word: unknown, and pretending it is fine would be worse.
//
// The custom hostname is keyed by the hostname on both sides, so Cloudflare's
// own id is never stored: every call looks the hostname up by name.
//
// developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/
import { answered, resent } from './api.ts'

/** The zone custom hostnames are attached to, and a token allowed Zone → SSL
 * and Certificates → Edit on it. `api` stands in for Cloudflare's in tests. */
export type Zone = { zone: string; token: string; api?: string }

/** The custom hostname as Cloudflare answers it: the fields read here, and no
 * more. `verification_errors` is what it says about the hostname pointing at
 * the zone; `ssl` is the certificate's own half. */
export type Custom = {
  id: string
  hostname: string
  status?: string
  verification_errors?: string[]
  ownership_verification?: { type: string; name: string; value: string }
  ssl?: {
    status?: string
    validation_errors?: { message?: string }[]
  }
}

let sent = (z: Zone, path: string, init: RequestInit = {}) =>
  resent(
    `${z.api ?? 'https://api.cloudflare.com/client/v4'}` +
      `/zones/${z.zone}/custom_hostnames${path}`,
    {
      ...init,
      headers: {
        authorization: `Bearer ${z.token}`,
        ...(init.headers as Record<string, string> ?? {}),
      },
    },
  )

/** The custom hostname for `host`, or null. */
export let custom = async (z: Zone, host: string): Promise<Custom | null> => {
  let found = await answered(
    await sent(z, `?hostname=${encodeURIComponent(host)}`),
  ) as Custom[]
  return found.find((c) => c.hostname == host) ?? null
}

/** Ask for `host`, its certificate validated over HTTP. Certificate
 * validation is separate from ownership: Cloudflare can activate a hostname
 * from a leftover CNAME, so only its ownership TXT challenge proves who
 * controls the DNS. */
export let provision = async (z: Zone, host: string) =>
  await answered(
    await sent(z, '', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hostname: host,
        ssl: {
          method: 'http',
          type: 'dv',
          settings: { min_tls_version: '1.2' },
        },
      }),
    }),
  ) as Custom

/** Give `host` back, answering whether there was one: a hostname Cloudflare
 * already dropped is a release with nothing left to do. */
export let release = async (z: Zone, host: string): Promise<boolean> => {
  let found = await custom(z, host)
  if (!found) return false
  await answered(await sent(z, `/${found.id}`, { method: 'DELETE' }))
  return true
}

export type State = 'done' | 'waiting' | 'error'
export type Step = {
  step: 'ownership' | 'dns' | 'validation' | 'certificate'
  state: State
  said: string
}

// The hostname's `status`, which is the validation step: whether Cloudflare
// has accepted this hostname as one the zone may serve.
// developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/domain-support/hostname-validation/validation-status/
let VALID: Record<string, [State, string]> = {
  active: ['done', 'Cloudflare serves this hostname'],
  active_redeploying: ['done', 'serving, with a change going out'],
  pending: ['waiting', 'Cloudflare has not seen the record point here yet'],
  provisioning: ['waiting', 'Cloudflare is setting the hostname up'],
  moved: [
    'error',
    'the record stopped pointing here, so Cloudflare gave up on it — put ' +
    'the CNAME back and detach and attach the domain again',
  ],
  blocked: ['error', 'Cloudflare will not serve this hostname'],
  deleted: [
    'error',
    'Cloudflare dropped the hostname after a week of it pointing nowhere — ' +
    'detach the domain and attach it again',
  ],
}

// And `ssl.status`, which is the certificate step.
// developers.cloudflare.com/ssl/reference/certificate-statuses/
let CERT: Record<string, [State, string]> = {
  active: ['done', 'the certificate is issued and serving'],
  initializing: ['waiting', 'the certificate has not been asked for yet'],
  pending_validation: [
    'waiting',
    'the certificate authority is waiting for the hostname to resolve here',
  ],
  pending_issuance: ['waiting', 'the certificate authority is issuing it'],
  pending_deployment: ['waiting', 'the certificate is going out to the edge'],
  pending_deletion: ['waiting', 'the certificate is being withdrawn'],
  expired: ['error', 'the certificate expired'],
  deleted: ['error', 'the certificate is gone'],
}

// A word neither table knows: `waiting`, carrying the word itself. A timeout
// is the one shape worth recognising by pattern, because every one of them
// says the same thing and the list of them grows.
let read = (
  table: Record<string, [State, string]>,
  status: string | undefined,
): [State, string] =>
  !status ? ['waiting', 'Cloudflare has not said yet'] : table[status] ??
    (/_timed_out$/.test(status)
      ? ['error', `Cloudflare gave up: ${status.replace(/_/g, ' ')}`]
      : ['waiting', `Cloudflare says ${status.replace(/_/g, ' ')}`])

// The DNS step. Cloudflare is the one that can see whether the name resolves
// here, and it says so in `verification_errors` ("custom hostname does not
// CNAME to this zone.") while the record is missing or not propagated yet. Its
// own words are handed on, being more specific than ours would be. CNAME
// flattening at an apex is why Cloudflare is asked rather than DNS: a
// flattened apex has no CNAME to find, and it works.
let dns = (c: Custom): [State, string] => {
  let errs = c.verification_errors ?? []
  let missing = errs.find((e) => /cname/i.test(e))
  if (missing) {
    return [
      'waiting',
      `${missing.replace(/\.$/, '')} — it is not added, or ` +
      'not propagated yet',
    ]
  }
  if (errs.length) return ['error', errs.join('; ')]
  if (c.status == 'moved' || c.status == 'deleted') {
    return ['error', 'the hostname stopped pointing here']
  }
  if (c.status == 'pending' && !c.ssl?.status) {
    return ['waiting', 'Cloudflare has not looked for the record yet']
  }
  return c.status == 'pending'
    ? ['waiting', 'Cloudflare is still checking where the name points']
    : ['done', 'the name resolves here']
}

let pair = ([state, said]: [State, string]) => ({ state, said })

/** How far `c` has come, in the order it happens, given whether its
 * ownership is `owned` already. */
export let steps = (c: Custom, owned = false): Step[] => {
  let bad = (c.ssl?.validation_errors ?? [])
    .map((e) => e.message).filter(Boolean).join('; ')
  let cert = read(CERT, c.ssl?.status)
  return [
    {
      step: 'ownership',
      state: owned ? 'done' : 'waiting',
      said: owned
        ? 'hostname ownership is verified'
        : 'add the ownership TXT record to verify control of this hostname',
    },
    { step: 'dns', ...pair(dns(c)) },
    { step: 'validation', ...pair(read(VALID, c.status)) },
    {
      step: 'certificate',
      ...pair(bad && cert[0] != 'done' ? ['error', bad] : cert),
    },
  ]
}

/** Active once every step is done, error the moment any is, pending
 * otherwise. */
export let stageOf = (steps: Step[]): 'error' | 'active' | 'pending' =>
  steps.some((s) => s.state == 'error')
    ? 'error' as const
    : steps.every((s) => s.state == 'done')
    ? 'active' as const
    : 'pending' as const

/** The steps as lines an agent reads out: what is left to wait for is always
 * the tail. */
export let reading = (steps: Step[]): string =>
  steps.map((s) =>
    `${
      s.state == 'done' ? '✓' : s.state == 'error' ? '✗' : '…'
    } ${s.step}: ${s.said}`
  ).join('\n')
