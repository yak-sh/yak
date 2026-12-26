// The seal on a number a space bought, and the door its texts come through
// (@yaks/phone/number-door), as this Worker lends it.
import type { Own, Sender } from '@yaks/phone'
import { callbackUrl, heldDoor as door } from '@yaks/phone/number-door'
import { apex } from '@yaks/platform/host'
import { opened, seal } from '@yaks/platform/seal'
import type { Env } from './env.ts'

let secretOf = (env: Env) => {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return env.SESSION_SECRET
}

/** Where a number's texts go, for a provider that sends them to a URL. */
export let callbackOf = async (
  env: Env,
  via: string,
  own: Own,
  number: string,
) =>
  callbackUrl(
    apex(env),
    via,
    await seal('held', { number }, secretOf(env)),
    own,
  )

export let heldDoor = (
  req: Request,
  env: Env,
  via: string,
  own: Own,
  account: Pick<Sender, 'media'>,
) =>
  door(
    {
      opened: (ticket) => opened('held', ticket, secretOf(env)),
      arrived: async (arrival) =>
        (await import('./operator-texts.ts')).arrived(env, arrival),
    },
    req,
    via,
    own,
    account,
  )
