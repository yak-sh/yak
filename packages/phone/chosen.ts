// Which phone a host texts and calls through: the one a space chose, else the
// host's own, among those its config's provider plugins lend (./plugin.ts).
// Every text that leaves through one asks first whether its number still
// stands, so queued work with an old assignment sends nothing.
import type { Transport } from './options.ts'
import type { Phone } from './plugin.ts'
import type { Own } from './provider.ts'
import { Blocked } from './text.ts'

/** The host's own line: the phone it sends through, and the numbers it is
 * retiring, which still answer what is texted to them. */
export type HostLine = { via: string; number?: string; retiring?: string[] }

type Binned = { trashed?: unknown }

/** Who holds a number, as the host's directory says. */
export type Lines = {
  heldLine: (
    number: string,
  ) => Promise<{ line: Binned; space: Binned } | null>
  textSpace: (number: string) => Promise<unknown>
  lined: (number: string) => Promise<unknown>
}

/** What a host lends the choice of a phone. */
export type Choosing = {
  /** every phone its config lends, by name; no key is read for it */
  lent: () => Promise<Record<string, Phone>>
  /** read the providers' keys, before a phone is used */
  keyed: () => Promise<unknown>
  sender: () => HostLine | undefined
  lines: () => Lines
  /** whether it texts people who are not signed in */
  signup: () => boolean
  /** run a send, traced as the provider's own time */
  sending: <T>(send: () => Promise<T>) => Promise<T>
}

/** A host's phones, chosen. */
export type Phones = {
  phones: () => Promise<Record<string, Phone>>
  /** The phones that open accounts using each person's own credentials. */
  ownPhones: () => Promise<Record<string, Own>>
  /** The phone lent as `via`, where one is. Routing checks names before
   * loading keys for a provider. */
  phoneNamed: (via: string) => Promise<Phone | undefined>
  /** The number and call capability a page can display from configuration. */
  phoneAddress: (
    chosen?: Transport,
  ) => Promise<{ number?: string; calling: boolean } | undefined>
  /** The numbers a space is texted at (its own, else the host's) and called
   * at (the host's, when it takes calls). */
  spaceNumbers: (
    space: { sender?: Transport },
  ) => Promise<{ text?: string; call?: string }>
  /** The phone a text goes through: the one `chosen` names, else the host's,
   * whose settings lie under any choice of the same provider. Undefined
   * where none is chosen or no plugin lends it. A reader in the directory's
   * own store can supply its local line lookups. */
  phoneAt: (chosen?: Transport, lines?: Lines) => Promise<Phone | undefined>
  /** `phoneAt`, which a text cannot go without. */
  phoneOf: (chosen?: Transport) => Promise<Phone>
  /** Whether `number` is the host's own: the one it sends from, or one it is
   * retiring. Where no phone is chosen, no number is. */
  platformAt: (number: string, platform?: Phone) => Promise<boolean>
  /** Whether the host texts people who are not signed in, and its phone
   * holds what it needs to send. */
  textable: () => Promise<boolean>
}

/** Choose among the phones a host lends. */
export let chosenPhones = (host: Choosing): Phones => {
  let named = async (via: string) => {
    let all = await host.lent()
    return Object.hasOwn(all, via) ? all[via] : undefined
  }

  let selected = async (chosen?: Transport) => {
    let { retiring: _, ...base } = host.sender() ?? { via: '' }
    let via = chosen?.via ?? base.via
    let phone = via ? await named(via) : undefined
    if (!phone) return undefined
    let { via: __, ...more } = { ...base.via == via ? base : {}, ...chosen }
    return {
      phone: phone.over(more),
      platform: phone.over(base.via == via ? base : {}),
    }
  }

  let guarded = (phone: Phone, platform: Phone, lines?: Lines): Phone => ({
    ...phone,
    over: (more) => guarded(phone.over(more), platform, lines),
    send: async (text) => {
      let number = text.from ?? await phone.from()
      let dir = lines ?? host.lines()
      let held = number ? await dir.heldLine(number) : null
      if (held?.line.trashed || held?.space.trashed) {
        throw new Blocked('This phone number is in the trash.')
      }
      if (
        number && !held && !await platformAt(number, platform) &&
        !await dir.textSpace(number) && !await dir.lined(number)
      ) {
        throw new Blocked('This phone number is no longer assigned.')
      }
      return await host.sending(() => phone.send(text))
    },
  })

  let phones: Phones['phones'] = async () => {
    await host.keyed()
    return host.lent()
  }

  let phoneNamed: Phones['phoneNamed'] = async (via) => {
    let phone = await named(via)
    if (phone) await host.keyed()
    return phone
  }

  let phoneAddress: Phones['phoneAddress'] = async (chosen) => {
    let found = await selected(chosen)
    return found && {
      number: found.phone.transport().number,
      calling: !!found.phone.caller,
    }
  }

  let phoneAt: Phones['phoneAt'] = async (chosen, lines) => {
    let found = await selected(chosen)
    if (!found) return undefined
    await host.keyed()
    return guarded(found.phone, found.platform, lines)
  }

  let platformAt: Phones['platformAt'] = async (number, platform) => {
    let own = host.sender()
    if (own?.retiring?.includes(number) || own?.number == number) return true
    let phone = platform ?? await phoneAt()
    return !!phone && number == await phone.from()
  }

  return {
    phones,
    phoneNamed,
    phoneAddress,
    phoneAt,
    platformAt,
    ownPhones: async () =>
      Object.fromEntries(
        Object.entries(await host.lent()).flatMap(([via, phone]) =>
          phone.own ? [[via, phone.own]] : []
        ),
      ),
    spaceNumbers: async (space) => {
      let [texts, calls] = await Promise.all([
        phoneAddress(space.sender),
        phoneAddress(),
      ])
      let text = texts?.number
      let call = calls?.calling ? calls.number : undefined
      return { ...text ? { text } : {}, ...call ? { call } : {} }
    },
    phoneOf: async (chosen) => {
      let phone = await phoneAt(chosen)
      if (phone) return phone
      let via = chosen?.via ?? host.sender()?.via
      throw new Error(
        via ? `No phone provider ${via}` : 'No phone is chosen here',
      )
    },
    textable: async () => {
      if (!host.signup()) return false
      let phone = await phoneAt()
      return !!phone && !phone.waiting?.()
    },
  }
}
