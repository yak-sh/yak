// Cloudflare for SaaS custom hostnames on one zone: a person's own domain
// served by the zone's fallback origin, and a reading of how far its
// provisioning has come. `steps` joins the ownership check to Cloudflare's
// verdicts (the records the person added, the hostname Cloudflare accepted
// and the certificate it issued), so a host can tell a record that has not
// arrived from a wait that needs nothing more of anybody. A word never seen
// before falls through as `waiting`: unknown, and pretending it is fine would
// be worse.
//
// No sentence here is for the person whose domain it is. A step is a state,
// which the host says in its own words, and what Cloudflare says about a
// hostname it is stuck on (`stuck`) is for the host's tracker.
//
// The custom hostname is keyed by the hostname on both sides, so Cloudflare's
// own id is never stored: every call looks the hostname up by name.
//
// developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/
import { answered, resent, Unavailable } from './api.ts'

/** The zone custom hostnames are attached to, and a token allowed Zone → SSL
 * and Certificates → Edit on it. `api` stands in for Cloudflare's in tests,
 * and `wait` for the pause before a call is sent again. */
export type Zone = {
  zone: string
  token: string
  api?: string
  wait?: (ms: number) => Promise<void>
}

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
    method?: string
    validation_records?: { txt_name?: string; txt_value?: string }[]
    validation_errors?: { message?: string }[]
  }
}

// A PATCH here only names the certificate wanted, so it is sent again when
// Cloudflare fails it. On 2026-12-25 one sent right after its hostname was made
// got a 500 that changed nothing, the next was accepted, and repeats of an
// accepted one kept the certificate and its TXT records (T-9964). A visitor may
// be waiting and each failure took five seconds, so it is sent three times at
// most: the next look asks again.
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
    init.method == 'PATCH' ? { idempotent: true, resends: 2 } : {},
    z.wait,
  )

// One call to the custom hostnames API, answered. Cloudflare refusing one is
// the platform's failure and never the person's, so what is thrown keeps its
// words and not its status: one under 500 reads as a refusal of whoever asked,
// which a door relays to them and the tracker never hears of
// (@yaks/tracker/report `refused`).
let asked = async (z: Zone, path: string, init?: RequestInit) => {
  try {
    return await answered(await sent(z, path, init))
  } catch (why) {
    if (!(why instanceof Error && 'status' in why)) throw why
    let Failure = why instanceof Unavailable ? Unavailable : Error
    throw new Failure(why.message, { cause: why })
  }
}

let written = (z: Zone, method: string, path: string, body: unknown) =>
  asked(z, path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }) as Promise<Custom>

/** The custom hostname for `host`, or null. */
export let custom = async (z: Zone, host: string): Promise<Custom | null> => {
  let found = await asked(
    z,
    `?hostname=${encodeURIComponent(host)}`,
  ) as Custom[]
  return found.find((c) => c.hostname == host) ?? null
}

/** How a certificate is validated. `http` needs no record of its own, and
 * finishes only once the name points here. `txt` needs a TXT record, and
 * finishes while the name still points elsewhere, so a name in use can move
 * with its certificate already issued. Cloudflare may renew one validated by
 * TXT over HTTP, while the hostname is active and its name points here.
 * developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/security/certificate-management/issue-and-validate/validate-certificates/txt/
 * developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/security/certificate-management/issue-and-validate/renew-certificates/ */
export type Method = 'http' | 'txt'

// The certificate a hostname is asked for with. Starting its validation over
// takes the method and type again.
let ssl = (method: Method) => ({
  method,
  type: 'dv',
  settings: { min_tls_version: '1.2' },
})

/** Ask for `host`, its certificate validated by `method`. Asking by the right
 * one spares a PATCH, which Cloudflare can fail on a hostname just made.
 * Certificate validation is separate from ownership: Cloudflare can activate a
 * hostname from a leftover CNAME, so only its ownership TXT challenge proves
 * who controls the DNS. */
export let provision = (
  z: Zone,
  host: string,
  method: Method = 'http',
): Promise<Custom> =>
  written(z, 'POST', '', { hostname: host, ssl: ssl(method) })

/** Give `host` back, answering whether there was one: a hostname Cloudflare
 * already dropped is a release with nothing left to do. */
export let release = async (z: Zone, host: string): Promise<boolean> => {
  let found = await custom(z, host)
  if (!found) return false
  await asked(z, `/${found.id}`, { method: 'DELETE' })
  return true
}

// Cloudflare gives up on a hostname that does not point here: `moved` first,
// and `deleted` a week later.
let dropped = (c: Custom) => c.status == 'moved' || c.status == 'deleted'

/** `host` as Cloudflare has it (`found`), set up again when it was dropped.
 * One it no longer lists is asked for anew, by `method`, and given a new
 * ownership challenge. One it lists as moved or deleted has its validation
 * started over, which puts it back to pending, so nothing is released first.
 * Any other is answered untouched: one that serves is never asked for again, and
 * one set up again waits until Cloudflare drops it again. Validation starts
 * over by the method it had, as Cloudflare asks; `validatedBy` changes it.
 * developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/domain-support/hostname-validation/validation-status/#refresh-validation */
export let revive = async (
  z: Zone,
  host: string,
  found: Custom | null,
  method?: Method,
): Promise<Custom> => {
  if (found) {
    return dropped(found)
      ? await written(z, 'PATCH', `/${found.id}`, {
        ssl: ssl(found.ssl?.method == 'txt' ? 'txt' : 'http'),
      })
      : found
  }
  try {
    return await provision(z, host, method)
  } catch (why) {
    // Two people looking at once both ask, and the later one can be refused
    // the hostname the other was just given.
    let given = await custom(z, host).catch(() => null)
    if (given) return given
    throw why
  }
}

export type State = 'done' | 'waiting' | 'error'
export type Step = {
  step: 'ownership' | 'dns' | 'validation' | 'certificate'
  state: State
}

// The hostname's `status`, which is the validation step: whether Cloudflare
// has accepted this hostname as one the zone may serve.
// developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/domain-support/hostname-validation/validation-status/
let VALID: Record<string, State> = {
  active: 'done',
  active_redeploying: 'done',
  pending: 'waiting',
  provisioning: 'waiting',
  moved: 'error',
  blocked: 'error',
  deleted: 'error',
}

// And `ssl.status`, which is the certificate step.
// developers.cloudflare.com/ssl/reference/certificate-statuses/
let CERT: Record<string, State> = {
  active: 'done',
  initializing: 'waiting',
  pending_validation: 'waiting',
  pending_issuance: 'waiting',
  pending_deployment: 'waiting',
  pending_deletion: 'waiting',
  expired: 'error',
  deleted: 'error',
}

// A word neither table knows waits. A timeout is the one shape worth
// recognising by pattern, because every one of them says the same thing and
// the list of them grows.
let timedOut = (status = '') => /_timed_out$/.test(status)

let read = (table: Record<string, State>, status = ''): State =>
  table[status] ?? (timedOut(status) ? 'error' : 'waiting')

/** Whether the certificate of `c` is issued. */
export let certified = (c: Custom | null): boolean =>
  read(CERT, c?.ssl?.status) == 'done'

/** `c` with its certificate validated by `method`, asked for again when it is
 * waiting on another method or validation timed out. One already issued is
 * left as it is. Cloudflare rechecks validation immediately on PATCH.
 * developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/reference/dcv-validation-backoff/ */
export let validatedBy = async (
  z: Zone,
  c: Custom,
  method: Method,
): Promise<Custom> =>
  certified(c) || !c.ssl?.method ||
    (c.ssl.method == method && !timedOut(c.ssl.status))
    ? c
    : await written(z, 'PATCH', `/${c.id}`, { ssl: ssl(method) })

/** The TXT records a certificate validated by TXT waits on. */
export let certificateRecords = (
  c: Custom | null,
): { type: string; name: string; value: string }[] =>
  !c || certified(c) || c.ssl?.method != 'txt'
    ? []
    : (c.ssl.validation_records ?? []).flatMap((r) =>
      r.txt_name && r.txt_value
        ? [{ type: 'TXT', name: r.txt_name, value: r.txt_value }]
        : []
    )

/** Whether Cloudflare serves `c` the moment its name points here: it accepted
 * the hostname and issued its certificate. */
export let prepared = (c: Custom | null): boolean =>
  !!c && read(VALID, c.status) == 'done' && certified(c)

// Why the certificate was refused, in the authority's own words.
let refusals = (c: Custom | null) =>
  (c?.ssl?.validation_errors ?? []).flatMap((e) => e.message || [])

// A certificate authority's words for a lookup of the name that got no answer:
// any SERVFAIL (Cloudflare's docs word it two ways), and Let's Encrypt's `DNS
// problem: …` (bdns/problem.go in its Boulder server, which Cloudflare's docs
// also show in lower case), all but NXDOMAIN, which is an answer. It has
// refused nothing, so the certificate waits on the name's DNS.
let UNLOOKED = /servfail|dns problem: (?!nxdomain )/i

// How Cloudflare puts a name that does not point here yet: one of three
// sentences, by what the account is entitled to.
// developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/domain-support/hostname-validation/error-codes/
let UNPOINTED = /cname|validation token was not found/i

// The DNS step. Cloudflare is the one that can see whether the name resolves
// here, and it says so in `verification_errors` while the record is missing or
// not propagated yet. CNAME flattening at an apex is why Cloudflare is asked
// rather than DNS: a flattened apex has no CNAME to find, and it works.
let dns = (c: Custom | null): State => {
  let errs = c?.verification_errors ?? []
  if (errs.some((e) => UNPOINTED.test(e))) return 'waiting'
  if (errs.length || (c && dropped(c))) return 'error'
  return !c || c.status == 'pending' ? 'waiting' : 'done'
}

// Whether a hostname that went live still serves: Cloudflare calls it active,
// and the certificate it serves with has not run out. Cloudflare keeps that one
// in place until the next is issued.
// developers.cloudflare.com/ssl/reference/certificate-statuses/#certificate-replacement
let serving = (c: Custom) =>
  VALID[c.status ?? ''] == 'done' && CERT[c.ssl?.status ?? ''] != 'error'

/** How far `c` has come, in the order it happens, given whether its
 * ownership is `owned` already. With no hostname at Cloudflare (null),
 * everything after ownership waits. One that is `live` already is done for as
 * long as it serves, so a certificate being replaced is no wait. One whose
 * name points `elsewhere` waits on its record, since Cloudflare accepts a
 * hostname on its ownership TXT alone. A certificate issued over HTTP shows the
 * name does reach here, as one proxied at its owner's own Cloudflare does. */
export let steps = (
  c: Custom | null,
  owned = false,
  live = false,
  elsewhere = false,
): Step[] => {
  let on = live && !!c && serving(c)
  let away = elsewhere && !(c?.ssl?.method == 'http' && certified(c))
  let points: State = on ? 'done' : dns(c)
  if (away && points == 'done') points = 'waiting'
  let cert: State = on ? 'done' : read(CERT, c?.ssl?.status)
  let declined = refusals(c).some((said) => !UNLOOKED.test(said))
  if (declined && cert != 'done') cert = 'error'
  return [
    { step: 'ownership', state: owned ? 'done' : 'waiting' },
    { step: 'dns', state: points },
    { step: 'validation', state: read(VALID, c?.status) },
    {
      step: 'certificate',
      // None can be issued before the record arrives, so one refused until
      // then is waiting on the record.
      state: points == 'waiting' && cert == 'error' ? 'waiting' : cert,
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

/** What Cloudflare says of a hostname it cannot bring up, in its own words and
 * for the host's tracker: one it blocked, or a certificate nobody will issue.
 * Nothing for one that is only waiting, nor for one it dropped, which `revive`
 * sets up again. */
export let stuck = (c: Custom): string | undefined =>
  dropped(c) || stageOf(steps(c)) != 'error' ? undefined : [
    `hostname ${c.status}`,
    `certificate ${c.ssl?.status}`,
    ...c.verification_errors ?? [],
    ...refusals(c),
  ].join('; ')

/** Operations on custom hostnames using the zone configured by a host. */
export type Hostnames<E> = {
  customOf: (env: E, host: string) => Promise<Custom | null>
  byTxt: (env: E, host: string) => Promise<Custom | null>
  provision: (env: E, host: string, method?: Method) => Promise<Custom>
  release: (env: E, host: string) => Promise<boolean>
  refreshed: (
    env: E,
    host: string,
    found: Custom | null,
    method?: Method,
  ) => Promise<Custom>
}

/** Bind custom hostname operations to a host's zone settings. */
export let hostnames = <E>(zone: (env: E) => Zone): Hostnames<E> => ({
  customOf: (env, host) => custom(zone(env), host),
  byTxt: async (env, host) => {
    let found = await custom(zone(env), host)
    return found && await validatedBy(zone(env), found, 'txt')
  },
  provision: (env, host, method) => provision(zone(env), host, method),
  release: (env, host) => release(zone(env), host),
  refreshed: async (env, host, found, method) => {
    let current = await revive(zone(env), host, found, method)
    return method ? validatedBy(zone(env), current, method) : current
  },
})
