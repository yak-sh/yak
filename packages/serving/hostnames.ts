// What the hostname a request arrived at means, before any route sees it: the
// addresses the platform owns, a sign-in handed to a person's own domain, and
// that domain carried to the space or app it opens. The directory's read of a
// domain, the provider's word on one still being set up and the pages are
// lent, since each is its host's.
import type { HostStage } from '@yaks/platform/directory-row'
import { apex, type Host } from '@yaks/platform/host'
import {
  aim,
  appGuideRead,
  type Domain,
  foreign,
  handedOff,
  platform,
  ready,
} from '@yaks/platform/routes'
import { caught } from '@yaks/workerd/defects'
import { moved } from './answers.ts'
import type { HostRoute } from './gateway.ts'
import { ARRIVE } from './handover.ts'
import { sealed } from './kept.ts'

/** A domain as the directory holds it. */
export type Named = Domain['host'] & {
  name: string
  space?: unknown
  trashed?: unknown
}

/** A domain and the place it opens, or no place where it is attached to
 * nothing. */
export type Attached<H extends Named = Named> = {
  host: H
  target: Pick<Domain, 'space' | 'app'> | null
}

/** What a host lends to read its hostnames. */
export type Hostnames<H extends Named = Named> = {
  env: Host
  /** the directory's read of a domain, for the request that asks */
  domain: (req: Request) => (name: string) => Promise<Attached<H> | null>
  /** how far a domain that does not serve yet has come, asked of its
   * provider; `host` is absent for a name the directory has never held, and
   * nothing is answered where the provider said nothing of it */
  look: (
    name: string,
    host?: H,
  ) => Promise<{ ready?: boolean; stage: HostStage } | void>
  /** a path the apex answers ahead of space isolation, or null */
  early?: (req: Request, path: string) => Promise<Response | null>
  /** the sign-in a person's own domain is handed (@yaks/identity/handoff) */
  handoff: (req: Request) => Promise<Response>
  /** the frame a renamed space takes a browser's kept data in
   * (./handover.ts `arriving`), or null */
  arrive?: (req: Request, space: string) => Promise<Response | null>
  /** the guide pages every hostname answers */
  guide: (req: Request) => Promise<Response>
  /** the page for an address nothing is at */
  lost: () => Response
  /** the page for a domain that does not serve yet */
  provisioning: (name: string, stage: 'pending' | 'error') => Response
}

// A foreign host that has reached the kernel but has nothing ready to answer
// with: a domain mid-provisioning, one its provider has stopped serving, or a
// name the directory has never seen.
//
// The directory's cached `stage` answers `active` for free, so a live domain
// pays no provider call on every request. Anything else asks the provider. A
// platform not configured to ask one falls back to a plain "still connecting"
// line rather than a 500 for every visitor of every domain being set up.
let settling = async <H extends Named>(
  lent: Hostnames<H>,
  name: string,
  host?: H,
): Promise<Response | null> => {
  let stage: HostStage = host?.stage == 'error' ? 'error' : 'pending'
  try {
    let now = await lent.look(name, host)
    // A visitor here can come before DNS shows us that the name has moved.
    if (host && now?.ready) return null
    if (host && now) stage = now.stage
  } catch (e) {
    // The provider unreachable or not configured: the cached stage above
    // still says something true, just without the per-step detail.
    caught(e, { request: 'domain settling' })
  }
  return stage == 'active' ? null : lent.provisioning(name, stage)
}

// A hostname someone else owns, aimed at a place of ours (T-33037, T-34596).
// The request is carried to the address that place already has on our own zone
// (@yaks/platform/routes `aim`), and every part below routes it from there, so
// a domain on a space is served by the same rungs as `<space>.yaks.app`. The
// browser stays on the person's domain; only the address the platform derives
// from the request moves, which is what puts a sign-in return on our own zone,
// where the session cookie is.
let domainRoute = async <H extends Named>(
  req: Request,
  lent: Hostnames<H>,
  name: string,
) => {
  if (!foreign(name, lent.env)) return null
  let read = lent.domain(req)
  let domain = await read(name)
  if (domain?.target && domain.host.trashed) {
    return new Response(
      'This domain is in the trash. Its owner can restore it.',
      { status: 410 },
    )
  }
  if (domain?.host.space && !domain.target) {
    return new Response('This domain is not attached to an app.', {
      status: 404,
    })
  }
  if (!domain?.target || !ready({ ...domain.target, host: domain.host })) {
    let hold = await settling(
      lent,
      name,
      domain?.target ? domain.host : undefined,
    )
    if (hold) return hold
    // Provisioning just changed. Route using the committed attachment.
    domain = await read(name)
  }
  // A browser keeps a permanent redirect, so a name is sent on only once the
  // one it goes to serves. Until then it shows the place itself.
  let next = domain?.target && domain.host.to
    ? await read(domain.host.to)
    : null
  if (
    next?.target && !next.host.trashed &&
    (ready({ ...next.target, host: next.host }) ||
      !await settling(lent, next.host.name, next.host))
  ) {
    let url = new URL(req.url)
    return moved(req, `https://${next.host.name}${url.pathname}${url.search}`)
  }
  return domain?.target ?? null
}

/** What a hostname answers or carries before a request is admitted, from what
 * its host lends. */
export let hostnames =
  <H extends Named>(lent: Hostnames<H>): HostRoute =>
  async (req, host, r, next) => {
    let { env } = lent
    let asked = new URL(req.url).pathname
    let early = host == apex(env) && await lent.early?.(req, asked)
    if (early) return early
    // `/.well-known/` on our own hostnames is the platform's, since an app
    // there would grant authority over a name that is ours. The apex's routes
    // answer it; on a space's hostname there is nothing to say, and an app
    // must not get it. A person's own domain is theirs, prefix and all.
    if (platform(host, asked, env)) {
      return sealed(r.space != null ? lent.lost() : await next(req), env)
    }
    // Unsealed: the page framing it is at the space's old name, which its own
    // policy names.
    if (r.space != null && asked == ARRIVE) {
      return await lent.arrive?.(req, r.space) ?? sealed(lent.lost(), env)
    }
    // The one identity door a person's own hostname answers, caught before
    // `aim` carries the request off to the app, so this hostname sets its own
    // host-only session cookie.
    if (handedOff(host, asked, env)) {
      return sealed(await lent.handoff(req), env)
    }
    // A domain with nothing ready is answered before space isolation and
    // routing: every path on it gets the same page, not just `/`.
    let domain = await domainRoute(req, lent, host)
    if (domain instanceof Response) return sealed(domain, env)
    if (appGuideRead(req.method, asked)) {
      return sealed(await lent.guide(req), env)
    }
    return r.space == null && domain
      ? (given: Request) => aim(given, host, domain, env)
      : null
  }
