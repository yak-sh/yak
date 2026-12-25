// An app's post room: the sender a letter leaves through, which a provider
// config.ts names lends (lent.ts).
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
// Whose mailbox an address is, the same derivation read the other way, is
// @yaks/mail/mailboxes, over @yaks/platform/host `mailNaming`.
import { toBase64url } from '@yaks/fp'
import { post, type Sender } from '@yaks/mail'
import { AwaitingSender, type Built, type Message } from '@yaks/host/senders'
import { BOT } from '@yaks/platform/bots'
import { apex } from '@yaks/platform/host'
import type { Env } from './env.ts'
import { type Post, posts } from './config.ts'
import { keyed } from './platform-keys.ts'
import { customFrom, mailSenderToken, mailVia } from './mail-sender.ts'
import { vaulted } from '@yaks/connections/vault'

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
): Sender => {
  let chosen = async (m: Message): Promise<Built> => {
    let custom = kind == posts.apps ? customFrom(env, m.from) : undefined
    let via = custom && env.STORE
      ? await mailVia(
        (await import('./directory.ts')).directoryOf(env.STORE),
        custom,
      )
      : undefined
    let domain = via && via != 'resend' || vaulted(env) ? custom : undefined
    return transport(env, kind, tags, domain, via)
  }
  return {
    send: async (m) => {
      let { sender, waiting } = await chosen(m)
      if (!sender) throw new AwaitingSender(waiting!)
      return sender.send(m)
    },
    once: async (m) => !!await (await chosen(m)).sender?.once?.(m),
  }
}

/** The sender the directory's own letters leave through: the platform's
 * post, and the apps' post for a letter from an address at the apex (a
 * space's own, whose Operator it is from, mail.ts `Letter.from`), since a
 * post's key may send only from the domain it is for (config.ts `posts`). */
export let platformPost = (env: Delivery): Sender => {
  let platform = outgoing(env, {}, posts.platform), apps = outgoing(env)
  let at = '@' + apex(env)
  let by = (m: Message) => m.from.toLowerCase().endsWith(at) ? apps : platform
  return {
    once: (m) => !m.connection && by(m).once!(m),
    send: async (m) => {
      if (!m.connection) return by(m).send(m)
      let [{ gmailPost }, { ctxOf }] = await Promise.all([
        import('@yaks/connections/gmail-outbox'),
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
