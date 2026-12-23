/**
 * Whose mailbox an address is, on a host that gives every place an address.
 *
 * Such a host hands out **spaces**, each with **apps** in it, and serves them
 * on the web at hostnames: a space at its subdomain of the host's domain, and
 * a space or one app at a domain of its own. A letter lands where the web page
 * at its hostname does, so one directory answers both.
 *
 * ```ts
 * import { addressed } from '@yaks/mail/mailboxes'
 * import { equal } from '@yaks/testing'
 *
 * let at = { domain: 'books.example', slug: /^[a-z0-9-]+$/ }
 * equal(addressed('ada.cookbook@books.example', at), {
 *   space: 'ada',
 *   app: 'cookbook',
 * })
 * equal(addressed('Clerk@Ada.Books.Example', at), {
 *   space: 'ada',
 *   local: 'clerk',
 * })
 * equal(addressed('clerk@ada.example', at), {
 *   host: 'ada.example',
 *   local: 'clerk',
 * })
 * equal(addressed('a.b.c@books.example', at), null)
 * ```
 *
 * @module
 */
import { parts } from './addr.ts'

/** The host's own domain, and what a space's or an app's name in an address
 * looks like. A name holds no dot, so the one dot in `ada.cookbook` is where
 * the space ends and the app begins. */
export type Naming = { domain: string; slug: RegExp }

/** What an address spells, as {@link addressed} reads it. */
export type Addressed =
  | { space: string; app: string | null }
  | { space: string; local: string }
  | { host: string; local: string }

/** What an address spells, before the directory is asked who holds it: at the
 * host's domain, a space and an app (`app` null for the space's own mailbox);
 * at a space's subdomain, the space and the local part; at any other hostname,
 * the hostname and the local part. `null` for one the host could never carry:
 * a second dot in a local part at its domain, a label that is not a name. */
export let addressed = (
  address: string,
  { domain, slug }: Naming,
): Addressed | null => {
  let split = parts(address.trim().toLowerCase())
  if (!split) return null
  let [local, host] = split
  if (host == domain) {
    let [space, app, ...rest] = local.split('.')
    if (rest.length || !slug.test(space ?? '')) return null
    if (app != null && !slug.test(app)) return null
    return { space, app: app ?? null }
  }
  if (!host.endsWith(`.${domain}`)) return { host, local }
  let space = host.slice(0, -domain.length - 1)
  return slug.test(space) ? { space, local } : null
}

/** A space or an app as a directory reads it. One in the trash has no
 * mailbox. */
export type Place = { eid: string; trashed?: unknown }

/** A mailbox: the space, and its app, or `null` for the space's own.
 * `custom` says the address is at a mail domain of the place's own. */
export type Box<S extends Place = Place, A extends Place = Place> = {
  space: S
  app: A | null
  custom?: true
}

/** The directory's reads a mailbox is found by. */
export type Reads<S extends Place = Place, A extends Place = Place> = {
  /** the space a name reaches, one it has left included */
  answering: (slug: string) => Promise<S | null>
  /** the app a name in a space reaches, one it has left included */
  answeringApp: (space: S, slug: string) => Promise<A | null>
  /** the place a hostname is aimed at, and where that hostname's mail is */
  serves: (host: string) => Promise<
    | { space: S; app: A | null; host: { mail?: { name: string } | null } }
    | null
  >
}

/**
 * Whose mailbox an address is, read where the web reads its hostname.
 *
 * - `<space>.<app>@<domain>` is that app, and `<space>@<domain>` the space's
 *   own mailbox.
 * - At a space's hostname (its subdomain, or a domain aimed at the space, or
 *   that domain's `mail.` domain) a local part that names one of its apps is
 *   that app, and any other is the space's own mailbox.
 * - At a hostname aimed at one app, every local part is that app.
 *
 * `null` is nobody's: an address the host does not carry, a place that is not
 * there or is in the trash, or an address at the host's domain naming an app
 * the space has not got.
 */
export let mailedTo = async <S extends Place, A extends Place>(
  address: string,
  dir: Reads<S, A>,
  naming: Naming,
): Promise<Box<S, A> | null> => {
  let at = addressed(address, naming)
  if (!at) return null
  let within = async (space: S, local: string): Promise<Box<S, A> | null> => {
    let app = naming.slug.test(local)
      ? await dir.answeringApp(space, local)
      : null
    return app ? opened(space, app) : { space, app: null }
  }
  if ('host' in at) {
    let aimed = await dir.serves(at.host) ??
      (at.host.startsWith('mail.') ? await dir.serves(at.host.slice(5)) : null)
    if (!aimed || aimed.space.trashed) return null
    let box = aimed.app
      ? opened(aimed.space, aimed.app)
      : await within(aimed.space, at.local)
    return box && aimed.host.mail?.name == at.host
      ? { ...box, custom: true }
      : box
  }
  let space = await dir.answering(at.space)
  if (!space || space.trashed) return null
  if ('local' in at) return await within(space, at.local)
  if (!at.app) return { space, app: null }
  return opened(space, await dir.answeringApp(space, at.app))
}

let opened = <S extends Place, A extends Place>(
  space: S,
  app: A | null,
): Box<S, A> | null => app && !app.trashed ? { space, app } : null

/** Whether a letter to `address` lands with the app `app`: in its own mailbox,
 * or in the space's own when `app` is the space's `home`. An app may write
 * from the addresses it holds and no other. */
export let heldBy = async <S extends Place, A extends Place>(
  address: string,
  app: string,
  dir: Reads<S, A> & { home: (space: S) => Promise<A | null> },
  naming: Naming,
): Promise<boolean> => {
  let box = await mailedTo(address, dir, naming)
  let held = box && (box.app ?? await dir.home(box.space))
  return held?.eid == app
}
