// Custom-domain sign-in handoff (T-33037), as pure logic — identity.ts wires
// it to a request. The platform authenticates a person, then hands the
// customer's own hostname a one-time token it spends here for a host-only
// cookie of its own, because the platform cookie is `yaks.app`'s and never
// rides to `herbusiness.com`. The token is bound to the person and the exact
// host, minted only for a directory-verified customer hostname, spent once, and
// dead in a minute — so it can neither be replayed to another host, made to
// name another person, nor used twice. No Cloudflare provider import lives here
// (unlike identity.ts), so this contract is unit-testable on its own; the
// handler there adds only the cookie and the redirect.
import type { Host } from '@yaks/platform/host'
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { opened, seal } from '@yaks/platform/seal'
import { foreign, HANDOFF } from '@yaks/platform/routes'

export { HANDOFF }
export let HANDOFF_LIFE: number = 60
export type Hand = {
  person: string
  host: string
  space?: string
  jti: string
  exp: number
  /** What the browser must hold in the host's `BEGAN` cookie to be signed in
   * without a consent press, for a sign-in that began on that host. */
  began?: string
}

// A directory, just enough to verify a hostname is a customer's (directory.ts
// `serves`: the hostname's app and space, or null for one never attached).
type Served = { space: { eid: string } }
type Serves<T extends Served = Served> = {
  serves: (host: string) => Promise<T | null>
}

/** Resolve the destination before offering consent or issuing a token, with
 * what the directory `served` there, which names it. */
export let destination = async <T extends Served>(
  dir: Serves<T>,
  back: string,
  env: Host = {},
): Promise<{ host: string; space: string; url: URL; served: T } | null> => {
  let url
  try {
    url = new URL(back)
  } catch {
    return null
  }
  let host = url.hostname.toLowerCase()
  if (url.protocol != 'https:' || !foreign(host, env)) return null
  let at = await dir.serves(host)
  return at ? { host, space: at.space.eid, url, served: at } : null
}

type Consent = { person: string; back: string; space: string; exp: number }

export let consenting = (
  secret: string,
  person: string,
  back: string,
  space: string,
): Promise<string> =>
  seal(
    'handoff-consent',
    {
      person,
      back,
      space,
      exp: Math.floor(Date.now() / 1000) + 600,
    } satisfies Consent,
    secret,
  )

export let consented = async (
  secret: string,
  person: string,
  back: string,
  space: string,
  token: string,
): Promise<boolean> => {
  let c = await opened<Consent>('handoff-consent', token, secret)
  return !!c && c.person == person && c.back == back && c.space == space &&
    typeof c.exp == 'number' && c.exp * 1000 > Date.now()
}

// The handoff URL for a return on a customer's own hostname, or null when
// `back` is not one the directory vouches for — the one guard between a token
// and a stranger's domain, an open redirect closed by verifying the
// destination rather than trusting the field. `onZone` stays pure and
// synchronous; this is the async, verified path beside it.
export let handoffTo = async (
  secret: string,
  dir: Serves,
  person: string,
  back: string,
  now: number = Date.now(),
  env: Host = {},
  space?: string,
  began?: string,
  zone?: { host: string; space: string },
): Promise<string | null> => {
  let urlOnZone = zone && URL.parse(back)
  let at = zone && urlOnZone && urlOnZone.protocol == 'https:' &&
      urlOnZone.host == zone.host
    ? { ...zone, url: urlOnZone }
    : await destination(dir, back, env)
  if (!at || space && space != at.space) return null
  let { host, url } = at
  let hand: Hand = {
    person,
    host,
    space: at.space,
    jti: crypto.randomUUID(),
    exp: Math.floor(now / 1000) + HANDOFF_LIFE,
    ...began ? { began } : {},
  }
  let to = new URL(`https://${host}${HANDOFF}`)
  to.searchParams.set('t', await seal('handoff', hand, secret))
  to.searchParams.set('next', safeNext(url.pathname + url.search + url.hash))
  return to.href
}

// A same-host relative path only: a scheme or a `//host` is coerced to '/', so
// the handoff cannot be bent into a second open redirect off the app's domain.
export let safeNext = (next: string): string =>
  next.startsWith('/') && !/^\/[/\\]/.test(next) ? next : '/'

// The person a valid token names, or null. Valid means: written under this
// secret, unexpired, minted for this host, and not already spent. `spend`
// records the jti and answers false if it was already spent (single use); it
// is injected so the store is the caller's (the meta store) and the test's.
// It runs last, so a token that fails any other check is never consumed.
export let opener = async (
  t: string,
  secret: string,
  host: string,
  spend: (jti: string) => Promise<boolean>,
  now: number = Date.now(),
  at: (hand: Hand) => boolean = () => true,
): Promise<
  { person: string; space: string | null; began?: string } | null
> => {
  let h = await opened<Hand>('handoff', t, secret)
  let sec = Math.floor(now / 1000)
  if (
    !h || typeof h.person != 'string' || typeof h.jti != 'string' ||
    typeof h.exp != 'number' || h.exp <= sec || h.host != host.toLowerCase() ||
    h.space != null && (typeof h.space != 'string' || !h.space) || !at(h)
  ) return null
  return await spend(h.jti)
    ? {
      person: h.person,
      space: h.space ?? null,
      ...h.began ? { began: h.began } : {},
    }
    : null
}

// The single-use ledger: a spent jti is a `handoff_spent` row in the meta
// store at an eid derived from it, written only where nothing ever stood
// (`$was` on the identity, which a grave fails too). The check and the write
// are one transaction in the store's Durable Object, so two spends at once, or
// from two locations, cannot both find it absent. `apply` is the store's
// kernel write (identity.ts wires meta.ts); a spend that loses answers false.
export let spender = (
  apply: (bundles: Bundle[]) => Promise<unknown>,
  now = Date.now,
): (jti: string) => Promise<boolean> =>
async (jti: string): Promise<boolean> => {
  try {
    await apply([{
      entity: { eid: derivedEid(`handoff|${jti}`) },
      handoff_spent: {
        expires: new Date(now() + HANDOFF_LIFE * 1000).toISOString(),
      },
      $was: { entity: { eid: null } },
    }])
    return true
  } catch (e) {
    if (e instanceof Stale) return false
    throw e
  }
}
