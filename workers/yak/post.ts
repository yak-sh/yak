// An app's post room: the address it writes from, the (space, app) an address
// names, and the sender a letter leaves through, which a provider config.ts
// names lends (lent.ts).
//
// The yaks.app address is a local part at the apex, and that is not a style
// choice. Cloudflare onboards mail per domain, thirty to a zone, and a
// wildcard MX is refused at RCPT — a probe to `probe@cf-bounce.yaks.app`,
// which has the Cloudflare MX, came back `550 5.1.1 Domain does not exist`
// (C-33769 on T-33684). So the one shape the zone carries for every space
// there will ever be is a local part at `yaks.app`. Jeff, 2026-09-05: "yeah,
// let's do space.app@yaks.app. space@yaks.app should also work (home app)".
// A place's other hostnames (its subdomain, a domain aimed at it, and that
// domain's `mail.` domain) take mail where a mail provider carries them
// (D-415), and a letter to one lands where its pages do.
//
// The two directions are one derivation read each way, in one file, because an
// app that writes from an address nobody can write back to is worse than an
// app with no address at all: this is what holds the outbound `from` (the
// sending effect, graph.ts) and the inbound route (`email()`, index.ts) to the
// same sentence. A slug carries no dot (@yaks/platform/routes `SLUG`), so the single dot in
// a local part is unambiguously the seam between the space and the app.
import { toBase64url } from '@yaks/fp'
import { parts, post, type Sender } from '@yaks/mail'
import { AwaitingSender, type Built } from '@yaks/host/senders'
import { SLUG } from '@yaks/platform/names'
import { BOT } from '@yaks/platform/bots'
import { apex, type Host } from '@yaks/platform/host'
import type { Env } from './env.ts'
import type { Directory } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Post, posts } from './config.ts'
import { keyed } from './platform-keys.ts'
import { customFrom, mailSenderToken, mailVia } from './mail-sender.ts'
import { vaulted } from '@yaks/platform/vault'

// Apply at the transport so app effects and platform letters obey one rule.
// A letter every recipient of which is the fleet's own (@yaks/platform/bots
// `BOT`) goes where it is addressed: those mailboxes land in the tasks graph,
// never a person's inbox, and a bot signs in on staging by reading its code
// there.
export let sink = <T extends string | string[]>(
  env: Pick<Env, 'MAIL_SINK'>,
  to: T,
  subject: string,
  cc?: string | string[],
): { to: string | T; subject: string } =>
  sunk(env, [to, cc ?? []].flat())
    ? {
      to: env.MAIL_SINK!,
      subject: `[to: ${[to].flat().join(', ')}] ${subject}`,
    }
    : { to, subject }

let sunk = (env: Pick<Env, 'MAIL_SINK'>, to: string[]) =>
  !!env.MAIL_SINK && !to.every((one) => one.toLowerCase().endsWith(BOT))

/** What an address spells, as {@link addressed} reads it. */
export type Addressed =
  | { space: string; app: string | null }
  | { space: string; local: string }
  | { host: string; local: string }

/**
 * What an address spells, before the directory is asked who holds it: at the
 * apex, a space and an app (`app` null for the space's own mailbox); at a
 * space's subdomain, the space and the local part; at any other hostname, the
 * hostname and the local part. `null` for one this platform could never carry:
 * a second dot in an apex local part, a label that is not a slug.
 *
 * ```ts
 * addressed('ada.cookbook@yaks.app') // { space: 'ada', app: 'cookbook' }
 * addressed('Clerk@Ada.Yaks.App')    // { space: 'ada', local: 'clerk' }
 * addressed('clerk@ada.example')     // { host: 'ada.example', local: 'clerk' }
 * addressed('a.b.c@yaks.app')        // null
 * ```
 */
export let addressed = (address: string, env: Host = {}): Addressed | null => {
  let split = parts(address.trim().toLowerCase())
  if (!split) return null
  let [local, host] = split
  let zone = apex(env)
  if (host == zone) {
    let [space, app, ...rest] = local.split('.')
    if (rest.length || !SLUG.test(space ?? '')) return null
    if (app != null && !SLUG.test(app)) return null
    return { space, app: app ?? null }
  }
  if (!host.endsWith(`.${zone}`)) return { host, local }
  let space = host.slice(0, -zone.length - 1)
  return SLUG.test(space) ? { space, local } : null
}

/** A mailbox: the space, and its app, or `null` for the space's own. */
export type Mailbox = { space: Space; app: App | null; custom?: true }

/** The directory's reads a mailbox is found by. */
export type Reads = Pick<
  Directory,
  'answering' | 'answeringApp' | 'serves' | 'home'
>

/**
 * The same derivation the other way: whose mailbox an address is, read where
 * the web reads its hostname (D-415, "Where a letter lands follows the web").
 *
 * - `<space>.<app>@yaks.app` is that app and `<space>@yaks.app` the space's
 *   own mailbox.
 * - At a space's hostname (its subdomain, or a domain aimed at the space, or
 *   that domain's `mail.` domain) a local part that names one of its apps is
 *   that app, and any other is the space's own mailbox.
 * - At a hostname aimed at one app, every local part is that app.
 *
 * A slug or hostname a place has left still answers, as its pages do
 * (directory.ts `answering`, `former`). `null` is nobody's: an address this
 * platform does not carry, a place that is not there or is in the trash, or
 * an apex address naming an app the space has not got.
 */
export let mailedTo = async (
  address: string,
  dir: Reads,
  env: Host = {},
): Promise<Mailbox | null> => {
  let at = addressed(address, env)
  if (!at) return null
  if ('host' in at) {
    let aimed = await dir.serves(at.host) ??
      (at.host.startsWith('mail.') ? await dir.serves(at.host.slice(5)) : null)
    if (!aimed || aimed.space.trashed) return null
    let mailbox = aimed.app
      ? opened(aimed.space, aimed.app)
      : await within(dir, aimed.space, at.local)
    return mailbox && aimed.host.mail?.name == at.host
      ? { ...mailbox, custom: true }
      : mailbox
  }
  let space = await dir.answering(at.space)
  if (!space || space.trashed) return null
  if ('local' in at) return await within(dir, space, at.local)
  if (!at.app) return { space, app: null }
  return opened(space, await dir.answeringApp(space, at.app))
}

// An app in the trash has no mailbox (erase.ts, T-34430), whichever address
// names it.
let opened = (space: Space, app: App | null): Mailbox | null =>
  app && !app.trashed ? { space, app } : null

// A local part at a space's hostname: one of its apps, else the space's own.
let within = async (dir: Reads, space: Space, local: string) => {
  let app = SLUG.test(local) ? await dir.answeringApp(space, local) : null
  return app ? opened(space, app) : { space, app: null }
}

/**
 * Whether a letter to `address` lands in app `app`'s store: its own mailbox,
 * or the space's own when `app` is the front page that one reaches for anyone
 * who is not asking the space's Operator (inbox.ts `opened`). What lets a
 * reply leave from the address the letter it answers was written to (graph.ts
 * `#posting`) and no address that is not the app's.
 */
export let heldBy = async (
  address: string,
  app: string,
  dir: Reads,
  env: Host = {},
): Promise<boolean> => {
  let box = await mailedTo(address, dir, env)
  let held = box && (box.app ?? await dir.home(box.space))
  return held?.eid == app
}

export let diverted = (
  sender: Sender,
  env: Pick<Env, 'MAIL_SINK'>,
): Sender => ({
  ...sender,
  send: (m) =>
    sender.send({
      ...m,
      ...sink(env, m.to, m.subject, [m.cc ?? [], m.bcc ?? []].flat()),
      ...(sunk(env, [m.to, m.cc ?? [], m.bcc ?? []].flat())
        ? { cc: undefined, bcc: undefined }
        : {}),
    }),
})

// A local run's sender (MAIL_DEV=1): each letter printed as one `yak-mail`
// line, the shape the test kernel's Email Sending stand-in writes (probe.ts
// `letters`). Explicitly local only: a deploy with no sender must never log
// sign-in codes.
let printed: Sender = {
  send: (m) => {
    console.log(`yak-mail ${
      JSON.stringify({
        to: m.to,
        subject: m.subject,
        body: m.text,
        replyTo: m.replyAddress,
        from: m.from,
        name: m.name,
      })
    }`)
    return Promise.resolve({})
  },
}

/** The sender the deploy's MAIL_VIA selects for a kind of letter (config.ts
 * `posts`), else the one that kind defaults to, or why it cannot send yet. A
 * letter from an attached `domain` leaves through the provider its mail
 * domain names instead (`via`): Resend only with the domain's scoped key.
 * The providers config.ts names lend the senders, read from the env, and
 * `tags` beside: what a provider's notice about the letter carries back
 * (mail-receipts.ts). Every sender it answers keeps the staging sink, and a
 * local run (MAIL_DEV) prints its letters instead, so app letters and
 * platform letters obey one rule. */
export let transport = async (
  env: Delivery,
  kind: Post = posts.apps,
  tags: Record<string, string> = {},
  domain?: string,
  via = 'resend',
): Promise<Built> => {
  if (env.MAIL_DEV == '1') return { sender: diverted(printed, env) }
  let scoped = !!domain && via == 'resend'
  let token = scoped && await mailSenderToken(env, domain!)
  if (scoped && !token) {
    return { waiting: `waiting for the verified sender for ${domain}` }
  }
  let built = post(
    { via: domain ? via : env.MAIL_VIA ?? kind.via },
    {
      senders: await (await import('./lent.ts')).lent(
        await keyed(env),
        'senders',
        kind,
        { tags, ...token ? { token } : {} },
      ),
    },
  )
  return built.sender ? { sender: diverted(built.sender, env) } : built
}

/** What a transport reads: the env the providers' options name, the deploy's
 * selection, the staging sink and the local switch. */
export type Delivery = Partial<Env>

/** The capability lent to stores, with one selected transport. `kind` is
 * whose letters these are: the platform's own, which only the directory
 * sends (graph.ts `senders`), leave as platform letters do. */
export let outgoing = (
  env: Delivery,
  tags: Record<string, string> = {},
  kind: Post = posts.apps,
): Sender => ({
  send: async (m) => {
    let custom = kind == posts.apps ? customFrom(env, m.from) : undefined
    let via = custom && env.STORE
      ? await mailVia(
        (await import('./directory.ts')).directoryOf(env.STORE),
        custom,
      )
      : undefined
    let domain = via && via != 'resend' || vaulted(env) ? custom : undefined
    let { sender, waiting } = await transport(env, kind, tags, domain, via)
    if (!sender) throw new AwaitingSender(waiting!)
    return sender.send(m)
  },
})

/** The sender the directory's own letters leave through: the platform's
 * post, and the apps' post for a letter from an address at the apex (a
 * space's own, whose Operator it is from, mail.ts `Letter.from`), since a
 * post's key may send only from the domain it is for (config.ts `posts`). */
export let platformPost = (env: Delivery): Sender => {
  let platform = outgoing(env, {}, posts.platform), apps = outgoing(env)
  let at = '@' + apex(env)
  return {
    send: async (m) => {
      if (!m.connection) {
        return (m.from.toLowerCase().endsWith(at) ? apps : platform).send(m)
      }
      let [{ gmailPost }, { ctxOf }] = await Promise.all([
        import('@yaks/platform/gmail-outbox'),
        import('./connections.ts'),
      ])
      return diverted(gmailPost(ctxOf(env as Env)), env).send(m)
    },
  }
}

/** A store locator as provider correlation metadata, never stored on mail. */
export let mailTags = (store: string): Record<string, string> => ({
  yak_store: toBase64url(new TextEncoder().encode(store)),
})
