/**
 * The domains a place takes and sends mail at, set up at whichever provider
 * carries them (@yaks/host/senders `MailDomains`): a domain of its own, whose
 * records its person writes ({@link attached}), and its subdomain of the
 * host's domain, whose records the host writes itself ({@link subdomains}).
 *
 * A mail domain is kept as `{name, via}`, its name and the provider's. Whether
 * its records have arrived is read from the provider every time and never
 * stored.
 *
 * @module
 */
import type { Mail, MailDomain } from '@yaks/domains/attach'
import { answered, hasMx, type Resolve } from '@yaks/domains/doh'
import { apex } from '@yaks/domains/setup'
import {
  type DomainRecord,
  type MailDomains,
  MailPending,
} from '@yaks/host/senders'

/** What setting up a mail domain reaches, whichever kind it is. */
export type Ports = {
  /** the provider named `via` */
  provider: (via: string) => Promise<MailDomains>
  /** the provider a new mail domain is set up with */
  via: string
  /** a failure caught and answered past, for the host's reporter */
  caught: (error: unknown, about: Record<string, string>) => void
}

/**
 * Where a hostname's mail goes: the hostname itself when it is an apex that
 * takes no mail yet, and `mail.<hostname>` otherwise. Beside mail the domain
 * already takes, so its mailboxes keep working and nothing is forwarded; and
 * below an apex, because the CNAME that serves the web there is the only
 * record DNS lets a name have, which leaves no room for an MX. Rejects when
 * DNS cannot say whether it takes mail.
 *
 * ```ts
 * import { mailHost } from '@yaks/mail/domains'
 * import { equal } from '@yaks/testing'
 *
 * let none = () => Promise.resolve({ Status: 0 })
 * equal(await mailHost(none, 'ada.example'), 'ada.example')
 * equal(await mailHost(none, 'www.ada.example'), 'mail.www.ada.example')
 * ```
 */
export let mailHost = async (
  resolve: Resolve,
  host: string,
): Promise<string> => {
  if (!apex(host)) return `mail.${host}`
  let reply = answered(await resolve(host, 'MX'), host, 'MX')
  return hasMx(reply) ? `mail.${host}` : host
}

/** The mail of domains people attach. */
export type Attached = {
  /** Where a newly attached hostname's mail goes, and the provider carrying
   * it. When DNS cannot say whether the domain takes mail, `mail.<host>`,
   * which leaves any mail it takes alone. */
  place: (host: string) => Promise<MailDomain>
  /** Set the mail domain up, or answer it as it is when it already is. */
  setUp: (mail: MailDomain) => Promise<Mail>
  /** The mail domain's records as they stand, each saying whether it has
   * arrived. */
  read: (mail: MailDomain) => Promise<Mail>
  /** Remove the mail domain at its provider. Rejects when the provider does
   * not take the removal, so a caller keeps its row to finish later. A
   * provider still waiting for its key set nothing up, so there is nothing to
   * remove. */
  remove: (mail: MailDomain | null) => Promise<void>
}

/** The mail of domains people attach. Mail never stops a domain serving the
 * web: a provider that cannot be reached, or refuses, is answered in the
 * `Mail`, and setting it up again finishes it. */
export let attached = (
  { provider, via, caught, resolve }: Ports & { resolve: Resolve },
): Attached => {
  let at = async (
    mail: MailDomain,
    run: (p: MailDomains) => Promise<Mail>,
  ): Promise<Mail> => {
    try {
      let p = await provider(mail.via)
      let waiting = p.waiting?.()
      return waiting ? { records: [], waiting } : await run(p)
    } catch (why) {
      if (why instanceof MailPending) {
        return { records: [], waiting: why.message }
      }
      caught(why, { request: 'mail domain', domain: mail.name, via: mail.via })
      return { records: [], failed: (why as Error).message }
    }
  }
  return {
    place: async (host) => {
      let name = await mailHost(resolve, host).catch((why) => {
        caught(why, { request: 'mail host', host })
        return `mail.${host}`
      })
      return { name, via }
    },
    setUp: (mail) =>
      at(mail, async (p) => ({ records: (await p.setup(mail.name)).records })),
    read: (mail) =>
      at(mail, async (p) => {
        let got = await p.read(mail.name)
        return got ? { records: got.records } : { records: [], absent: true }
      }),
    remove: async (mail) => {
      if (!mail) return
      let p = await provider(mail.via)
      if (!p.waiting?.()) await p.remove(mail.name)
    },
  }
}

/** The host's own DNS, as its subdomains' mail needs it
 * (@yaks/cloudflare/subdomains is one). */
export type Records = {
  /** Write a subdomain's mail records, keeping its web address resolving. */
  publish: (name: string, records: DomainRecord[]) => Promise<void>
  /** Remove what `publish` wrote. */
  withdraw: (name: string, records: DomainRecord[]) => Promise<void>
  /** Why nothing can be written yet. Absent or empty, it can. */
  waiting?: () => string | undefined
}

/** A place with a subdomain: its name, the names it has left, and its mail
 * domain once one is set up. */
export type Owner = {
  eid: string
  slug: string
  slugs: string[]
  mail?: MailDomain | null
}

/** What subdomains' mail reaches beside its provider. */
export type SubdomainPorts<O extends Owner> = Ports & {
  /** the domain the subdomains are under */
  domain: string
  dns: Records
  /** whether a place may have mail at its subdomain */
  entitled: (owner: O) => boolean
  /** the place holding a name now */
  holder: (slug: string) => Promise<O | null>
  /** keep the mail domain a place was given */
  save: (owner: O, mail: MailDomain) => Promise<unknown>
}

/** The mail of places' subdomains. */
export type Subdomains<O extends Owner> = {
  /** The place used mail, sending or receiving: its subdomain is set up if it
   * is entitled to one and has none yet. Never rejects, since a letter is
   * never held up by it: a provider or DNS without its key waits silently, and
   * any other failure is reported, to be tried again at the next letter. */
  used: (owner: O) => Promise<void>
  /** Publish records a provider answered later than it was asked, for the
   * place whose subdomain `name` is. Any other name is left alone. */
  publish: (name: string, records: DomainRecord[]) => Promise<void>
  /** Remove a place's mail domains, its current subdomain's and each former
   * one no other place has taken since, with their records. Rejects when the
   * provider or the DNS refuses, so the place's row stays to finish from. */
  remove: (owner: O) => Promise<void>
}

// When each setup under way in this process began, by place, so two letters at
// once ask once: a value, never the setup's promise, which may settle only in
// the request that made it (@yaks/fp `Scope`). A setup whose request ended
// unfinished is begun again after `SETTING`.
let running = new Map<string, number>()
let SETTING = 60_000

/**
 * Mail at places' subdomains: `clerk@ada.books.example` for the place `ada`.
 *
 * Each subdomain is a mail domain of its own at the provider, set up the first
 * time its place uses mail and not before, since a provider counts domains.
 * The host holds the DNS, so it writes the records itself. A renamed place has
 * its new subdomain set up at its next letter, and the former one stays, so
 * mail to it keeps arriving. A place no longer entitled keeps receiving where
 * it did: only {@link Subdomains.remove} removes a mail domain.
 */
export let subdomains = <O extends Owner>(
  { provider, via, caught, domain, dns, entitled, holder, save }:
    SubdomainPorts<O>,
): Subdomains<O> => {
  let nameOf = (slug: string) => `${slug}.${domain}`
  let wants = (o: O) => entitled(o) && o.mail?.name != nameOf(o.slug)
  let write = async (owner: O, name: string, records: DomainRecord[]) => {
    await dns.publish(name, records)
    await save(owner, { name, via })
  }
  let setUp = async (owner: O) => {
    let name = nameOf(owner.slug)
    let p = await provider(via)
    if (p.waiting?.() || dns.waiting?.()) return
    await write(owner, name, (await p.setup(name)).records)
    // Reading asks the provider to check the records just written.
    await p.read(name)
  }
  return {
    used: async (owner) => {
      if (!wants(owner)) return
      if (Date.now() - (running.get(owner.eid) ?? -Infinity) < SETTING) return
      running.set(owner.eid, Date.now())
      try {
        await setUp(owner)
      } catch (why) {
        if (!(why instanceof MailPending)) {
          caught(why, { request: 'subdomain mail', space: owner.slug })
        }
      } finally {
        running.delete(owner.eid)
      }
    },
    publish: async (name, records) => {
      if (!name.endsWith(`.${domain}`)) return
      let slug = name.slice(0, -domain.length - 1)
      if (slug.includes('.') || dns.waiting?.()) return
      let owner = await holder(slug)
      if (owner && wants(owner)) await write(owner, name, records)
    },
    remove: async (owner) => {
      if (!owner.mail) return
      let p = await provider(owner.mail.via)
      if (p.waiting?.() || dns.waiting?.()) return
      for (let slug of [owner.slug, ...owner.slugs]) {
        let held = slug == owner.slug ? owner : await holder(slug)
        if (held && held.eid != owner.eid) continue
        let name = nameOf(slug)
        // A name whose records have yet to be answered has had none written.
        let got = await p.read(name).catch((why) => {
          if (!(why instanceof MailPending)) throw why
        })
        // The records go first: once the domain is removed, a retry cannot
        // read which they were.
        await dns.withdraw(name, got?.records ?? [])
        await p.remove(name)
      }
    },
  }
}
