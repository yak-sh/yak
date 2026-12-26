/**
 * `@yaks/platform/host` — a deployment's own addresses: the apex it answers
 * at, a space's hostname under it, and the platform's text said with them.
 *
 * ```ts
 * import { spaceHost, url } from '@yaks/platform/host'
 * import { assertEquals } from '@std/assert'
 * assertEquals(spaceHost({ APEX: 'yaks.fyi' }, 'ada'), 'ada.yaks.fyi')
 * assertEquals(url({}, '/login'), 'https://yaks.app/login')
 * assertEquals(url(undefined, '/login'), 'https://yaks.app/login')
 * assertEquals(url({ ORIGIN: 'http://localhost:8787' }, '/x'), 'http://localhost:8787/x')
 * ```
 *
 * @module
 */
import type { Naming } from '@yaks/mail/mailboxes'
import type { Site } from '@yaks/mail/member-letters'
import { INVITED, PLATFORM, SLUG } from './names.ts'
import type { ManageView } from './routes.ts'

/** A deployment: its addresses, and which deploy of it is running, read
 * from its bindings, so a Worker's env is one. */
export type Host = {
  /** This request uses a connector that cannot offer digital purchases. */
  commerceRestricted?: true
  /** the hostname it answers at; `yaks.app` when unset */
  APEX?: string
  /** the origin its own pages are at, where that is not `https://` and the
   * apex: a server on a person's machine, at its own scheme and port */
  ORIGIN?: string
  /** the path of its Connections page, on a server whose one person keeps
   * them all; a space's settings page when unset */
  CONNECTIONS_PAGE?: string
  /** the pages it draws beside a space's conversation, on a server that has
   * only some of them; every one when unset */
  pages?: readonly ManageView[]
  /** `1` on a local run, where `x-yak-host` may name the hostname */
  LOCAL_DEV?: string
  /** which deploy is running */
  CF_VERSION_METADATA?: { id: string; tag?: string; timestamp?: string }
}

// Addresses belong to the deployment; the product is always called yaks.app.
export let apex = (env: Host = {}) => env.APEX || PLATFORM
export let spaceHost = (env: Host, space: string) => `${space}.${apex(env)}`
export let url = (env: Host = {}, path = '') =>
  `${env.ORIGIN ?? `https://${apex(env)}`}${path}`
/** Whether an address is on the apex. */
export let onApex = (at: string, env: Host): boolean => {
  try {
    return new URL(at).hostname == apex(env)
  } catch {
    return false
  }
}

/** Whether a page of ours sent it: the browser says the post is the apex's
 * own, or names the apex as its origin. A page served with `no-referrer` (the
 * sign-in handoff) sends `Origin: null`, but its fetch is still same-origin. */
export let fromOurs = (req: Request, env: Host): boolean => {
  let origin = req.headers.get('origin')
  return req.headers.get('sec-fetch-site') == 'same-origin' ||
    !!origin && onApex(origin, env)
}

/** The canonical address of an app on its space's hostname. */
export let appUrl = (
  space: { slug: string },
  app: { slug: string; home?: boolean },
  env: Host = {},
): string =>
  `https://${spaceHost(env, space.slug)}/` + (app.home ? '' : `${app.slug}/`)

// The address a reader answers. It lives here, with the deployment's other
// addresses.
export let replyTo = (env: Host = {}) => `hello@${apex(env)}`
// The address a stranger writes to sign up (D-136811, @yaks/operator/operator-letters). Its
// local part is RESERVED (directory.ts), so no space answers to it.
export let signupAddress = (env: Host = {}) => `signup@${apex(env)}`

let addresses: RegExp = new RegExp(
  `\\bhttps?:\\/\\/[^\\s<>"'\`]+|(?:@|\\.)${
    apex().replaceAll('.', '\\.')
  }\\b(?![\\p{L}\\p{N}_@-]|\\.[\\p{L}\\p{N}_-])`,
  'giu',
)

// Platform content keeps its product name. Only addresses change when those
// same source files are served by another deployment; user app content never
// passes through here. A suffix on somebody else's domain is not our address,
// and an address under one of `kept` is production's wherever it is served,
// as the home page's demos are: apps of the demo space, which only production
// holds.
export let hosted = (
  text: string,
  env: Host,
  kept: readonly string[] = [],
): string =>
  apex(env) == apex() ? text : text.replace(addresses, (address) => {
    if (address[0] == '@' || address[0] == '.') return address[0] + apex(env)
    if (kept.some((at) => address.startsWith(at))) return address
    let host
    try {
      // Prose and Markdown can put punctuation just after an address.
      host = new URL(address.replace(/[.,;!?)]+$/, '')).hostname
    } catch {
      return address
    }
    if (host != apex() && !host.endsWith(`.${apex()}`)) return address
    return address.replace(
      /^(https?:\/\/(?:[^/?#]*@)?)([^/?#:]+)/i,
      (_all, prefix: string, name: string) =>
        prefix + host.slice(0, -apex().length) + apex(env) +
        name.slice(host.length),
    )
  })

/** How this deployment's mail addresses are spelled (@yaks/mail/mailboxes):
 * at its apex, with a space's and an app's slug. */
export let mailNaming = (env: Host = {}): Naming => ({
  domain: apex(env),
  slug: SLUG,
})

/**
 * The address an app writes from: `<space>.<app>@yaks.app`, and
 * `<space>@yaks.app` for the space's HOME app — the one whose address is the
 * bare hostname (directory.ts `url`), so its mailbox is the bare name too.
 * Given the mail domain its place sends from (D-415), the app's name at that
 * domain, and the space's name there for the home app: the space's own
 * mailbox at a space's domain, as `<space>@yaks.app` is at the apex.
 *
 * ```ts
 * mailFrom('ada', 'cookbook')                     // 'ada.cookbook@yaks.app'
 * mailFrom('ada', null)                           // 'ada@yaks.app'
 * mailFrom('ada', 'cookbook', {}, 'ada.example')  // 'cookbook@ada.example'
 * ```
 */
export let mailFrom = (
  space: string,
  app: string | null,
  env: Host = {},
  domain?: string | null,
): string =>
  domain
    ? `${app ?? space}@${domain}`
    : `${app ? `${space}.${app}` : space}@${apex(env)}`

/** The space's subdomain when its mail is set up there, or null. */
export let subdomainMail = (
  env: Host,
  space: { slug: string; mail?: { name: string } | null },
): string | null => {
  let name = spaceHost(env, space.slug)
  return space.mail?.name == name ? name : null
}

/** An app's address at its space's subdomain, once mail is set up there:
 * its name, and every other name too for the front page, which the space's
 * own mailbox reaches for anyone not asking its Operator. */
export let subdomainBox = (
  env: Host,
  space: Parameters<typeof subdomainMail>[1],
  app: { slug: string; home: boolean },
): string | null => {
  let name = subdomainMail(env, space)
  if (!name) return null
  return `${app.slug}@${name}` +
    (app.home ? ` and any other name at ${name}` : '')
}

/** Who a space's letter is from: the space's own address, under its
 * Operator's name, which the reader's mail shows.
 *
 * ```ts
 * import { envelope } from '@yaks/platform/host'
 * import { equal } from '@yaks/testing'
 * equal(envelope({ slug: 'ada', operator: 'Nova' }), {
 *   from: 'ada@yaks.app',
 *   name: 'Nova',
 * })
 * ```
 */
export let envelope = (
  space: { slug: string; operator: string },
  env: Host = {},
): { from: string; name: string } => ({
  from: mailFrom(space.slug, null, env),
  name: space.operator,
})

/** What a member letter (@yaks/mail/member-letters) is lent of this
 * deployment's addresses.
 *
 * ```ts
 * import { site } from '@yaks/platform/host'
 * import { equal } from '@yaks/testing'
 * equal(site({ APEX: 'yaks.app' }).invite('k7q2m'), 'https://yaks.app/i/k7q2m')
 * ```
 */
export let site = (env: Host = {}): Site => ({
  url: (path = '') => url(env, path),
  replyTo: replyTo(env),
  invite: (code) => url(env, `${INVITED}${code}`),
})
