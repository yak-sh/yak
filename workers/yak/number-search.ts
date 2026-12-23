// A person's number search, and what a phone provider slow to answer it says
// to them: plainly that it is slow, never a fault reported. Each search notes
// the provider's answer, so one that stays slow is reported (phone-slow.ts).
import type { Offer } from '@yaks/phone'
import { Unsent } from '@yaks/host/senders'
import { caught } from '@yaks/workerd/defects'
import type { Env } from './env.ts'
import { slowPhone } from '@yaks/platform/number-tools'
import { noted } from './phone-slow.ts'

export let searched = async (
  env: Env,
  via: string,
  find: () => Promise<Offer[]>,
) => {
  let note = (slow?: Unsent) =>
    noted(env, via, slow).catch((e) =>
      caught(e, { request: 'note phone provider', provider: via })
    )
  try {
    let offers = await find()
    await note()
    return offers
  } catch (error) {
    if (!(error instanceof Unsent)) throw error
    await note(error)
    throw slowPhone()
  }
}
