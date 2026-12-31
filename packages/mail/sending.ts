/**
 * How a host that gives places addresses sends their letters: the provider a
 * letter leaves through, the address a place writes from, and where every
 * letter goes on a deployment that must not write to people.
 *
 * The host's own letters (`platform`) and its places' (`apps`) are two kinds,
 * each with a provider it takes unless the deployment names another. A letter
 * from a domain somebody attached leaves through the provider carrying that
 * domain, which for Resend means the domain's own scoped key.
 *
 * Whose mailbox an address is, the same derivation read the other way, is
 * ./mailboxes.ts.
 *
 * @module
 */
import { fromBase64url, toBase64url } from '@yaks/fp'
import {
  AwaitingSender,
  type Built,
  type Message,
  type Sender,
} from '@yaks/host/senders'
import type { Vault } from '@yaks/secrets'
import {
  customFrom as outside,
  type SenderKeys,
  senderKeys,
} from './mail-senders.ts'
import { post } from './transport.ts'

/** A kind of letter: the sender it takes where the deployment names none. */
export type Kind = { via: string }

/** The directory's reads a sending address is found by. */
export type SendingReads<S = { eid: string; slug: string }> = {
  /** an app's slug, and the mail domains it or its space may send from */
  sendingMail: (
    space: string,
    app?: string,
  ) => Promise<{ slug?: string; domains: string[] }>
  answeringApp: (space: S, slug: string) => Promise<unknown>
}

/** The directory's read of the mail domain a hostname holds. */
export type Carried = {
  serves: (host: string) => Promise<
    | {
      host: { mail?: { name: string; via: string; sends?: boolean } | null }
    }
    | null
  >
}

/** What a host lends its sending, each read from its environment at use. */
export type SendingHost<E, K extends Kind> = {
  /** the deployment's own mail domain */
  apex: (env: E) => string
  /** the address every letter goes to instead, on a deployment with one */
  sink: (env: E) => string | undefined
  /** the end of the addresses a sink leaves alone, such as `@bot.example` */
  spared: string
  /** whether letters are printed and never sent: a local run */
  printed: (env: E) => boolean
  /** the sender the deployment names for every letter */
  via: (env: E) => string | undefined
  /** where scoped sending keys are kept, when it can keep any */
  vault: (env: E) => Vault | undefined
  kinds: { platform: K; apps: K }
  /** the store that writes the host's own letters, which a provider's notice
   * about one comes back to */
  store?: string
  /** the senders the providers of `kind` lend */
  senders: (
    env: E,
    kind: K,
    add: { tags: Record<string, string>; token?: string },
  ) => Promise<Readonly<Record<string, Sender>>>
  /** the directory, when there is one to ask */
  directory: (env: E) => Carried | undefined
  /** the sender of a letter that names a connection */
  connected: (env: E) => Promise<Sender>
}

/** Sending, over an environment `E` and the host's kinds of letter `K`. */
export type Sending<E, K extends Kind> = {
  /** The reader and subject a letter leaves with: a deployment's sink, saying
   * whom it was to, unless every reader is one the sink spares. */
  sink: <T extends string | string[]>(
    env: E,
    to: T,
    subject: string,
    cc?: string | string[],
  ) => { to: string | T; subject: string }
  /** A sender whose letters go to the deployment's sink. */
  diverted: (sender: Sender, env: E) => Sender
  /** The sender a kind of letter leaves through, or why it cannot send yet.
   * A letter from an attached `domain` leaves through the provider its mail
   * domain names (`via`): Resend only with the domain's scoped key. `tags`
   * are what a provider's notice about the letter carries back. */
  transport: (
    env: E,
    kind?: K,
    tags?: Record<string, string>,
    domain?: string,
    via?: string,
  ) => Promise<Built>
  /** One sender choosing each letter's transport as it is sent. */
  outgoing: (env: E, tags?: Record<string, string>, kind?: K) => Sender
  /** The sender of the host's own letters: its platform post, and the apps'
   * for a letter from an address at the apex, since a post's key may send
   * only from the domain it is for. */
  platformPost: (env: E) => Sender
  /** The attached domain `address` is at, when not the deployment's. */
  customFrom: (env: E, address: string) => string | undefined
  /** Whether a scoped key is held for a domain, verified or not. */
  hasMailSender: (env: E, domain: string) => Promise<boolean>
  /** Keep a domain's verdict, and its scoped key where one came. A domain
   * unverified for a while uses the same key once verified again. */
  setMailSender: (
    env: E,
    domain: string,
    verified: boolean,
    token?: string,
  ) => Promise<void>
  dropMailSender: (env: E, domain: string) => Promise<void>
  /** A verified domain's scoped key. */
  mailSenderToken: (env: E, domain: string) => Promise<string | undefined>
  /** The address an app writes from at an attached domain, if any. */
  appAddress: (
    env: E,
    dir: Pick<SendingReads, 'sendingMail'>,
    space: string,
    app: string,
  ) => Promise<string | undefined>
  /** The address a space's Operator writes from. */
  operatorAddress: <S extends { eid: string; slug: string }>(
    env: E,
    dir: SendingReads<S>,
    space: S,
  ) => Promise<string>
  /** Whether a letter can leave from `address`, at an attached domain, now. */
  sendsFrom: (env: E, dir: Carried, address: string) => Promise<boolean>
}

/** The provider a letter from an attached domain leaves through: the one its
 * hostname's mail domain names, at the hostname itself or its `mail.` domain;
 * none when no hostname holds mail at `domain`.
 *
 * ```ts
 * import { mailVia } from '@yaks/mail/sending'
 * import { equal } from '@yaks/testing'
 *
 * let mail = { name: 'mail.ada.example', via: 'resend' }
 * let dir = {
 *   serves: (at: string) =>
 *     Promise.resolve(at == 'ada.example' ? { host: { mail } } : null),
 * }
 * equal(await mailVia(dir, 'mail.ada.example'), 'resend')
 * equal(await mailVia(dir, 'ada.example'), undefined)
 * ```
 */
export let mailVia = async (
  dir: Carried,
  domain: string,
): Promise<string | undefined> => (await carried(dir, domain))?.via

// The mail domain a hostname holds, at the hostname or its `mail.` domain.
let carried = async (dir: Carried, domain: string) => {
  let aimed = await dir.serves(domain) ??
    (domain.startsWith('mail.') ? await dir.serves(domain.slice(5)) : null)
  let mail = aimed?.host.mail
  return mail?.name == domain ? mail : undefined
}

/** A store's locator as the tags a provider's notice brings back, never
 * stored on the letter. */
export let mailTags = (store: string): Record<string, string> => ({
  yak_store: toBase64url(new TextEncoder().encode(store)),
})

/** The store {@link mailTags} named.
 *
 * ```ts
 * import { mailTags, taggedStore } from '@yaks/mail/sending'
 * import { equal } from '@yaks/testing'
 *
 * equal(taggedStore(mailTags('ada/cookbook')), 'ada/cookbook')
 * equal(taggedStore({}), undefined)
 * ```
 */
export let taggedStore = (
  tags: Record<string, string> = {},
): string | undefined =>
  tags.yak_store && new TextDecoder().decode(fromBase64url(tags.yak_store))

// A local run's sender: each letter printed as one `yak-mail` line. A deploy
// with no sender must never reach it, since it logs sign-in codes.
let printer: Sender = {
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

/** Sending over what a host lends. */
export let sending = <E, K extends Kind>(
  host: SendingHost<E, K>,
): Sending<E, K> => {
  let { apps, platform } = host.kinds
  let keys = (env: E): SenderKeys | undefined => {
    let vault = host.vault(env)
    return vault && senderKeys(vault)
  }
  let customFrom = (env: E, address: string) => outside(host.apex(env), address)
  let mailSenderToken = async (env: E, domain: string) =>
    await keys(env)?.token(domain)

  let sunk = (env: E, to: string[]) =>
    !!host.sink(env) &&
    !to.every((one) => one.toLowerCase().endsWith(host.spared))
  let sink = <T extends string | string[]>(
    env: E,
    to: T,
    subject: string,
    cc?: string | string[],
  ): { to: string | T; subject: string } =>
    sunk(env, [to, cc ?? []].flat())
      ? {
        to: host.sink(env)!,
        subject: `[to: ${[to].flat().join(', ')}] ${subject}`,
      }
      : { to, subject }
  let diverted = (sender: Sender, env: E): Sender => ({
    ...sender,
    send: (m) => {
      let copied = [m.cc ?? [], m.bcc ?? []].flat()
      return sender.send({
        ...m,
        ...sink(env, m.to, m.subject, copied),
        ...sunk(env, [m.to, copied].flat())
          ? { cc: undefined, bcc: undefined }
          : {},
      })
    },
  })

  let transport = async (
    env: E,
    kind: K = apps,
    tags: Record<string, string> = {},
    domain?: string,
    via = 'resend',
  ): Promise<Built> => {
    if (host.printed(env)) return { sender: diverted(printer, env) }
    let scoped = !!domain && via == 'resend'
    let token = scoped ? await mailSenderToken(env, domain!) : undefined
    if (scoped && !token) {
      return { waiting: `waiting for the verified sender for ${domain}` }
    }
    let built = post(
      { via: domain ? via : host.via(env) ?? kind.via },
      {
        senders: await host.senders(env, kind, {
          tags,
          ...token ? { token } : {},
        }),
      },
    )
    return built.sender ? { sender: diverted(built.sender, env) } : built
  }

  let outgoing = (
    env: E,
    tags: Record<string, string> = {},
    kind: K = apps,
  ): Sender => {
    let chosen = async (m: Message): Promise<Built> => {
      let custom = kind == apps ? customFrom(env, m.from) : undefined
      let dir = custom ? host.directory(env) : undefined
      let mail = dir && await carried(dir, custom!)
      // Turned off for this domain, its letters wait until it is on again.
      if (mail?.sends === false) {
        return { waiting: `waiting for sending from ${custom} to be turned on` }
      }
      let via = mail?.via
      let domain = via && via != 'resend' || host.vault(env)
        ? custom
        : undefined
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

  let selected = async (env: E, domains: string[]) => {
    for (let domain of domains) {
      if (await mailSenderToken(env, domain)) return domain
    }
  }

  return {
    sink,
    diverted,
    transport,
    outgoing,
    customFrom,
    mailSenderToken,
    platformPost: (env) => {
      let tags = host.store ? mailTags(host.store) : {}
      let ours = outgoing(env, tags, platform), theirs = outgoing(env, tags)
      let at = '@' + host.apex(env)
      let by = (m: Message) => m.from.toLowerCase().endsWith(at) ? theirs : ours
      return {
        once: (m) => !m.connection && by(m).once!(m),
        send: async (m) =>
          m.connection
            ? await diverted(await host.connected(env), env).send(m)
            : await by(m).send(m),
      }
    },
    hasMailSender: async (env, domain) => !!await keys(env)?.has(domain),
    setMailSender: async (env, domain, verified, token) => {
      let held = keys(env)
      if (!held && token) throw new Error('no vault is set up here')
      await held?.keep(domain, verified, token)
    },
    dropMailSender: async (env, domain) => await keys(env)?.drop(domain),
    appAddress: async (env, dir, space, app) => {
      if (!host.vault(env)) return
      let { slug, domains } = await dir.sendingMail(space, app)
      let domain = slug && await selected(env, domains)
      if (domain) return `${slug}@${domain}`
    },
    operatorAddress: async (env, dir, space) => {
      let domain = host.vault(env) &&
        await selected(env, (await dir.sendingMail(space.eid)).domains)
      if (!domain) return `${space.slug}@${host.apex(env)}`
      // Outside app routing, when an app has the same slug as its space.
      let taken = await dir.answeringApp(space, space.slug)
      return `${taken ? space.slug + '+operator' : space.slug}@${domain}`
    },
    sendsFrom: async (env, dir, address) => {
      let domain = customFrom(env, address)
      let mail = domain && await carried(dir, domain)
      if (!domain || !mail || mail.sends === false) return false
      let { via } = mail
      return via != 'resend' || !!await mailSenderToken(env, domain)
    },
  }
}
