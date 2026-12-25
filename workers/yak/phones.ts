// The phones the platform texts and calls through: each provider plugin
// config.ts `phoneConfig` names, lent under its name (lent.ts) with
// the options its entry gives it. The Operator's texts and calls, app texts,
// and sign-in texts use the selected phone with the platform's keys.
import { Blocked, type Own, type Transport } from '@yaks/phone'
import { type Directory, directoryOf } from './directory.ts'
import type { Phone } from '@yaks/phone/plugin'
import { phoneConfig } from './config.ts'
import type { Env } from './env.ts'
import { sharing } from '@yaks/workerd/shared'
import { keyed, keysOn } from './platform-keys.ts'
import { observer } from '@yaks/workerd/defects'
import { spanned } from '@yaks/workerd/hops'
import { CARRIER } from '@yaks/operator/operator-timing'

// One lending per environment. Its options read the environment as they are
// used, so a secret put after the first text is used by the next.
let held = new WeakMap<object, Record<string, Phone>>()

// A phone plugin's texter is its phone (@yaks/phone/plugin `texters`).
let lend = async (env: Env) =>
  await (await import('./lent.ts')).lent(env, 'texters', phoneConfig, {
    // Read at each call: a phone outlives the request that first lent it.
    get observe() {
      return observer()
    },
  }) as Record<string, Phone>
let configured = (env: Env) => sharing(held, env, () => lend(env))

/** Every phone config.ts `phoneConfig` lends, by name. Two plugins lending
 * one name are refused: which answers would be an accident of order. */
export let phones = async (env: Env): Promise<Record<string, Phone>> =>
  configured(await keyed(env))

/** The phones that open accounts using each person's own credentials. */
export let ownPhones = async (env: Env): Promise<Record<string, Own>> =>
  Object.fromEntries(
    Object.entries(await configured(keysOn(env))).flatMap(([via, phone]) =>
      phone.own ? [[via, phone.own]] : []
    ),
  )

/** The phone config.ts `phoneConfig` lends as `via`, where one does.
 * Routing checks names before loading keys for a provider. */
export let phoneNamed = async (
  env: Env,
  via: string,
): Promise<Phone | undefined> => {
  let phone = await named(env, via)
  if (phone) await keyed(env)
  return phone
}

let named = async (env: Env, via: string) => {
  let all = await configured(keysOn(env))
  return Object.hasOwn(all, via) ? all[via] : undefined
}

let selected = async (env: Env, chosen?: Transport) => {
  let { retiring: _, ...base } = env.PHONE_SENDER ?? { via: '' }
  let via = chosen?.via ?? base?.via
  let phone = via ? await named(env, via) : undefined
  if (!phone) return undefined
  let { via: __, ...more } = { ...base.via == via ? base : {}, ...chosen }
  return {
    phone: phone.over(more),
    platform: phone.over(base.via == via ? base : {}),
  }
}

/** The number and call capability a page can display from configuration. */
export let phoneAddress = async (env: Env, chosen?: Transport) => {
  let found = await selected(env, chosen)
  return found && {
    number: found.phone.transport().number,
    calling: !!found.phone.caller,
  }
}

/** The numbers a space's Operator is texted at (the space's own, else the
 * platform's) and called at (the platform's, when it takes calls). */
export let spaceNumbers = async (
  env: Env,
  space: { sender?: Transport },
): Promise<{ text?: string; call?: string }> => {
  let [texts, calls] = await Promise.all([
    phoneAddress(env, space.sender),
    phoneAddress(env),
  ])
  let text = texts?.number
  let call = calls?.calling ? calls.number : undefined
  return { ...text ? { text } : {}, ...call ? { call } : {} }
}

type Lines = Pick<Directory, 'heldLine' | 'textSpace' | 'lined'>

/**
 * The phone a text goes through: the one `chosen` names, a space's own
 * (`sender{via}` beside its `phone{number}`), else the platform's
 * (`PHONE_SENDER`), whose settings lie under any choice of the same
 * provider. Undefined where none is chosen or no plugin lends it. A reader
 * in the directory store can supply its local line lookups.
 */
export let phoneAt = async (
  env: Env,
  chosen?: Transport,
  lines?: Lines,
): Promise<Phone | undefined> => {
  let found = await selected(env, chosen)
  if (!found) return undefined
  await keyed(env)
  return guarded(env, found.phone, found.platform, lines)
}

// Every outgoing text, including queued work with an old assignment, asks
// the present trash state at the generic phone boundary.
let guarded = (
  env: Env,
  phone: Phone,
  platform: Phone,
  lines?: Lines,
): Phone => ({
  ...phone,
  over: (more) => guarded(env, phone.over(more), platform, lines),
  send: async (text) => {
    let number = text.from ?? await phone.from()
    let dir = lines ?? directoryOf(env.STORE)
    let held = number ? await dir.heldLine(number) : null
    if (held?.line.trashed || held?.space.trashed) {
      throw new Blocked('This phone number is in the trash.')
    }
    if (
      number && !held && !await platformAt(env, number, platform) &&
      !await dir.textSpace(number) && !await dir.lined(number)
    ) {
      throw new Blocked('This phone number is no longer assigned.')
    }
    // The provider's own time, traced so a tool that texts is timed apart
    // from it (@yaks/operator/operator-timing `CARRIER`).
    return await spanned(CARRIER, () => phone.send(text))
  },
})

/** Whether `number` is the platform's own: the one it sends from, or one it
 * is retiring (`PHONE_SENDER`'s `retiring`), which still answers what is
 * texted to it. Where no phone is chosen, no number is. */
export let platformAt = async (
  env: Env,
  number: string,
  platform?: Phone,
) => {
  let sender = env.PHONE_SENDER
  if (sender?.retiring?.includes(number) || sender?.number == number) {
    return true
  }
  let phone = platform ?? await phoneAt(env)
  return !!phone && number == await phone.from()
}

/** {@link phoneAt}, which a text cannot go without. */
export let phoneOf = async (env: Env, chosen?: Transport): Promise<Phone> => {
  let phone = await phoneAt(env, chosen)
  if (phone) return phone
  let via = chosen?.via ?? env.PHONE_SENDER?.via
  throw new Error(via ? `No phone provider ${via}` : 'No phone is chosen here')
}

/**
 * Whether the platform texts people who are not signed in: signing up by text
 * (`TEXT_SIGNUP`) is switched on, off until the toll-free verification covers
 * it (T-138775), and the platform's phone holds what it needs to send. The
 * invite's QR code (referral.ts `numberOf`) and a code by text on the sign-in
 * card (identity.ts) wait on it alike.
 */
export let textable = async (env: Env): Promise<boolean> => {
  if (env.TEXT_SIGNUP != 'on') return false
  let phone = await phoneAt(env)
  return !!phone && !phone.waiting?.()
}
