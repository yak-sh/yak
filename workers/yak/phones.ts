// The phones config.ts `phoneConfig` names, lent under their names (lent.ts)
// with this Worker's keys, directory and own line. Which one a text or a call
// goes through is @yaks/phone/chosen's.
import type { Transport } from '@yaks/phone'
import { chosenPhones, type Lines, type Phones } from '@yaks/phone/chosen'
import type { Phone } from '@yaks/phone/plugin'
import { CARRIER } from '@yaks/operator/operator-timing'
import { observer } from '@yaks/workerd/defects'
import { spanned } from '@yaks/workerd/hops'
import { sharing } from '@yaks/workerd/shared'
import { phoneConfig } from './config.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { keyed, keysOn } from './platform-keys.ts'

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

let over = (env: Env): Phones =>
  chosenPhones({
    lent: () => {
      let keys = keysOn(env)
      return sharing(held, keys, () => lend(keys))
    },
    keyed: () => keyed(env),
    sender: () => env.PHONE_SENDER,
    lines: () => directoryOf(env.STORE),
    // Off until the toll-free verification covers it (T-138775).
    signup: () => env.TEXT_SIGNUP == 'on',
    sending: (send) => spanned(CARRIER, send),
  })

export let phones = (env: Env) => over(env).phones()
export let ownPhones = (env: Env) => over(env).ownPhones()
export let phoneNamed = (env: Env, via: string) => over(env).phoneNamed(via)
export let phoneAddress = (env: Env, chosen?: Transport) =>
  over(env).phoneAddress(chosen)
export let spaceNumbers = (env: Env, space: { sender?: Transport }) =>
  over(env).spaceNumbers(space)
export let phoneAt = (env: Env, chosen?: Transport, lines?: Lines) =>
  over(env).phoneAt(chosen, lines)
export let phoneOf = (env: Env, chosen?: Transport) => over(env).phoneOf(chosen)
export let platformAt = (env: Env, number: string, platform?: Phone) =>
  over(env).platformAt(number, platform)
export let textable = (env: Env) => over(env).textable()
