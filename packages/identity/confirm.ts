// What only a person may do, and an agent may only ask for: the acts that
// cannot be taken back. Each is two steps. The agent's tool takes the step
// that can be undone (app_delete puts an app in the trash), or none at all,
// and asks: it mails the space's owner a letter whose link carries an hour's
// ticket. The act is the owner's press on the page that link opens, signed in
// on the web (@yaks/dashboard/confirm-kind `confirmDoor`), at the one door
// every kind shares: `/space/<slug>/confirm/<kind>/<target>`.
//
// A kind is data, declared beside what it acts on (@yaks/phone/number-trash):
// how its target is found again, what the person types back, what the letter
// and the page say goes, and the act. An act that cannot be undone is one more
// kind, never one more page.
//
// A space's own deletion keeps its door (@yaks/directory/erase), because it
// is two acts there: its owner may put it in the trash by typing its name,
// and only a ticket erases it.
import type { Kind } from '@yaks/dashboard/confirm-kind'
import { bullets, confirmation } from '@yaks/mail/letters'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { apex, envelope, type Host } from '@yaks/platform/host'
import { opened, seal } from '@yaks/platform/seal'
import { refuse } from '@yaks/tools/arguments'

/** How long a confirmation link can authorize its named action. */
export let LIFE: number = 60 * 60_000

/** The letter that carries a ticket, as the host's mail takes it. */
export type ConfirmLetter =
  & { to: string; subject: string; body: string }
  & ReturnType<typeof envelope>

/** What a host lends the letter that asks. */
export type ConfirmHost = {
  env: Host
  /** what the ticket is sealed with */
  secret?: string
  mail: (letter: ConfirmLetter) => Promise<unknown>
}

/** What the letter carries: which act, on what, in which space, for whom,
 * and the unix second it dies. The kernel signs it; nobody else can mint
 * one. */
export type Ticket = {
  kind: string
  space: string
  target: string
  person: string
  exp: number
}

export let ticket = (
  kind: string,
  space: Space,
  target: string,
  person: string,
  secret: string,
): Promise<string> =>
  seal(
    'confirm',
    {
      kind,
      space: space.eid,
      target,
      person,
      exp: Math.floor((Date.now() + LIFE) / 1000),
    } satisfies Ticket,
    secret,
  )

export let ticketed = async (
  token: string,
  secret: string,
  now: number = Date.now(),
): Promise<Ticket | null> => {
  let t = await opened<Ticket>('confirm', token, secret)
  return t && typeof t.kind == 'string' && typeof t.space == 'string' &&
      typeof t.target == 'string' && typeof t.person == 'string' &&
      typeof t.exp == 'number' && t.exp * 1000 > now
    ? {
      kind: t.kind,
      space: t.space,
      target: t.target,
      person: t.person,
      exp: t.exp,
    }
    : null
}

/** The door, and the door with a ticket in hand: the address the letter
 * carries and the page posts back to. */
export let door = (
  slug: string,
  kind: string,
  target: string,
  token?: string,
  env: Host = {},
): string =>
  `https://${apex(env)}/space/${slug}/confirm/${kind}/${target}` +
  (token ? `?t=${encodeURIComponent(token)}` : '')

/**
 * The letter that carries a ticket, from the space's Operator (@yaks/platform
 * /letters `confirmation`): mechanical, since its link and its list are the
 * point. The directory sends it, so neither the space's monthly emails nor
 * its trash ever hold it back; only its owner is sent one, so a reply reaches
 * the Operator as any member's letter does (@yaks/operator/operator-letters).
 */
export let letter = <T, E>(
  k: Kind<T, E>,
  space: Space,
  t: T,
  link: string,
  env: Host = {},
): Omit<ConfirmLetter, 'to'> => ({
  ...envelope(space, env),
  ...confirmation({
    space,
    subject: k.title(t),
    asked: `Your assistant asked, in ${space.slug}.${apex(env)}: ${k.title(t)}`,
    until: k.until(t),
    link,
    what: k.reversible
      ? 'It stays recoverable until restored or an owner confirms a purge. What stops:'
      : 'It cannot be undone. It destroys:',
    lines: k.lines(space, t, env),
  }),
})

/**
 * An agent's whole part in an act it cannot do: the letter to the address
 * the caller signs in with (never one the agent named), carrying the ticket.
 * Answers what the agent tells the person.
 */
export let requested = async <T, E>(
  { env, secret, mail }: ConfirmHost,
  dir: Pick<Directory, 'emailAt'>,
  space: Space,
  person: string,
  k: Kind<T, E>,
  target: string,
  t: T,
): Promise<string> => {
  if (!secret) {
    throw new Error('the platform cannot sign a confirmation link here')
  }
  let to = await dir.emailAt(person)
  if (!to) throw refuse('missing', 'we have no address to write to you at')
  let link = door(
    space.slug,
    k.kind,
    target,
    await ticket(k.kind, space, target, person, secret),
    env,
  )
  await mail({ to, ...letter(k, space, t, link, env) })
  return `nothing has happened yet. ${k.until(t)} An assistant cannot do ` +
    'this: a letter from their Operator is on its way to the address they ' +
    'sign in with, ' +
    'carrying a link that does it. It lasts an hour, and opening it asks ' +
    'them once more. Tell them to check their email. What it would ' +
    `destroy:\n${bullets(k.lines(space, t, env))}`
}
