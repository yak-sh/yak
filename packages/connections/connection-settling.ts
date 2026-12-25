// Settling a sign-in that finished at its broker, which never sends the person
// back: the connection is read again until it holds a grant, and a grant some
// other account approved waits for that account to confirm it by letter.
import { type Built, line, sub } from '@yaks/query'
import { CONNECTION, holds, type Integration, known, settle } from './mod.ts'
import { PROVISIONAL } from '@yaks/effects'
import type { Bundle, Comp } from '@yaks/graph'
import { SECRET } from '@yaks/secrets'
import { type Host, spaceHost, url } from '@yaks/platform/host'
import { caught } from '@yaks/workerd/defects'
import { seal } from '@yaks/platform/seal'
import { refuse } from '@yaks/tools/arguments'
import type { Directory } from '@yaks/platform/directory-client'
import type { Letter } from '@yaks/platform/directory-letter'
import {
  comp,
  type ConnectionEnv,
  type ConnectionReads,
  integrationOf,
} from './connection-reads.ts'

/** Where the account that approved a brokered connect begun by someone else
 * answers it, from the link mailed to it (`approving`). */
export let APPROVE: string = '/connections/approve'

// A space as a person asked to give it their account reads it: by its
// address, which its owner cannot make read as another's, and the title they
// chose beside it as theirs, on one line.
export let spaceNamed = (
  env: Host,
  at: { slug: string; title?: string | null },
): string => {
  let address = spaceHost(env, at.slug)
  let title = at.title?.replace(/\s+/g, ' ').trim()
  return title && title != at.slug
    ? `${address} (its owner calls it “${title}”)`
    : address
}

// The mark on a connection whose brokered grant waits for the account that
// approved it (@yaks/connections `settle`).
export let APPROVING: string = 'approving'

// What a connection held for the account that approved it waits on, as its
// row says it; empty for one not held.
export let waitsOn = (b: Bundle): string => {
  let { account } = comp(b, APPROVING)
  if (!b[APPROVING]) return ''
  return account
    ? `Approved by ${account}, which isn't your address: waiting for it ` +
      'to confirm by the link we mailed it'
    : "Approved by an account the service didn't name, so nothing was connected"
}

// What the link mailed to an approving account carries.
export type Approval = { connection: string; id: string }

/** What settling takes from a host's environment. */
export type SettlingEnv = ConnectionEnv & { SESSION_SECRET?: string }

/** What a host lends settling: its reads, its directory and its mail. */
export type Settles<E extends SettlingEnv> =
  & Pick<ConnectionReads<E>, 'ctxOf' | 'readOf'>
  & {
    directory: (env: E) => Directory
    mail: (env: E) => (letter: Letter) => Promise<unknown>
  }

/** Settling, bound to one host. */
export type Settling<E extends SettlingEnv> = {
  ready: (env: E, connection: string) => Promise<void>
  whose: (env: E, b: Bundle) => Promise<string>
  settling: (
    env: E,
    owners: string[],
    integration?: string | string[],
  ) => Promise<number>
  settled: (
    env: E,
    rows: Bundle[],
    named: (
      name: string,
    ) => Integration | undefined | Promise<Integration | undefined>,
  ) => Promise<number>
}

/** Bind settling to a host. */
export let connectionSettling = <E extends SettlingEnv>(
  { ctxOf, readOf, directory, mail }: Settles<E>,
): Settling<E> => {
  // A connected mark is written beside the credential, before the vault has
  // sealed it. Do not replace a working loan when sealing was given up on.
  let ready = async (env: E, connection: string) => {
    let [b] = await readOf(env)(
      line`.entity.eid=${connection}&.${CONNECTION}&?${SECRET}&?failed&?exception&?content&?${PROVISIONAL}`,
    )
    if (!holds(b)) {
      throw new Error('The connection was not saved.')
    }
    let why = comp(b, 'failed').reason ??
      (b.exception ? comp(b, 'content').body : undefined) ??
      comp(b, PROVISIONAL).note
    if (why) throw refuse('connection', String(why))
  }

  // Whose a connection is, as a letter or page names it.
  let whose = async (env: E, b: Bundle) => {
    let owner = String(comp(b, CONNECTION).owner)
    let at = await directory(env).at(owner)
    return at ? `the space ${spaceNamed(env, at)}` : 'an account on yaks.app'
  }

  // A brokered grant held because the account that approved it is not the
  // beginner's (`settle`): that account is mailed, once per held grant, a link
  // to confirm or decline it. Only the account the service named is ever
  // written to.
  let askApprover = async (
    env: E,
    b: Bundle,
    i: Integration,
    held: Comp,
  ) => {
    let to = String(held.account ?? '')
    if (!to.includes('@') || !env.SESSION_SECRET) return
    let t = await seal(
      'approving',
      { connection: b.entity.eid, id: String(held.id) } satisfies Approval,
      env.SESSION_SECRET,
    )
    let link = `${url(env, APPROVE)}?t=${encodeURIComponent(t)}`
    let service = i.title || i.name
    let began = held.began ? String(held.began) : 'Someone'
    await mail(env)({
      to,
      subject: `Connect your ${service} to yaks.app?`,
      body: `You just gave ${service} access to ${to}. ${began} began this ` +
        `connect, for ${await whose(env, b)}, and nothing is connected until ` +
        `you confirm it here:\n\n${link}\n\nIf that wasn't you, or you don't ` +
        `mean to give them your account, decline, or ignore this letter: the ` +
        `access is forgotten in a day.`,
      about: b.entity.eid,
    })
  }

  /** Settle each needed connection `owners` hold through a brokered
   * integration (@yaks/connections `settle`), or through `integration` alone
   * (one name, or several), and each one they began signing in to again there
   * (`reconnecting`), or held there for the account that approved it
   * (`approving`): a sign-in that finished at its broker, which never sends
   * the person back to us. Whoever reads a person's connections settles theirs
   * first, so nothing waits on the broker telling us. */
  let settling = async (
    env: E,
    owners: string[],
    integration?: string | string[],
  ): Promise<number> => {
    let { read } = ctxOf(env).graph
    let held = owners.filter(Boolean)
    let named = integration
      ? line`&.${CONNECTION}.integration=${integration}`
      : line``
    let due = (only: Built) =>
      read(line`.${CONNECTION}.owner=${held}${sub(only)}${sub(named)}&*`)
    let needed = held.length
      ? (await Promise.all([
        due(line`&!${SECRET}.value`),
        due(line`&.reconnecting`),
        due(line`&.${APPROVING}`),
      ])).flat()
      : []
    return await settled(env, needed, (name) => known(read, name))
  }

  /** Settle each of `rows` that is a needed connection through a brokered
   * integration, as `named` reads it → how many it changed: connected, or
   * held for the account that approved it (`askApprover`). A
   * broker that fails is ours to hear about, and the connection stays needed
   * for the next read. */
  let settled = async (
    env: E,
    rows: Bundle[],
    named: (
      name: string,
    ) => Integration | undefined | Promise<Integration | undefined>,
  ): Promise<number> => {
    let c = ctxOf(env)
    let needed = rows.filter((b) =>
      b[CONNECTION] &&
      (!holds(b) || b.reconnecting || b[APPROVING])
    )
    let made = await Promise.all(needed.map(async (b) => {
      let i = await named(integrationOf(b))
      if (!i?.broker) return 0
      try {
        let out = await settle(c, b.entity.eid)
        let held = out.find((o) => APPROVING in o)
        if (held) {
          if (held[APPROVING]) {
            await askApprover(env, b, i, comp(held, APPROVING))
          }
          return 1
        }
        if (!out.length) return 0
        await ready(env, b.entity.eid)
        return 1
      } catch (e) {
        caught(e, { request: 'settle', integration: i.name })
        return 0
      }
    }))
    return made.reduce((n: number, m) => n + m, 0)
  }

  return { ready, whose, settling, settled }
}
