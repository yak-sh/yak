// A person's number search, and what a phone provider slow to answer it says
// to them: plainly that it is slow, never a fault reported. The tracker counts
// each failure and opens a bug for one that lasts (@yaks/outside).
import type { Offer } from '@yaks/phone'
import { Unsent } from '@yaks/host/senders'
import { slowPhone } from '@yaks/phone/number-tools'

export let searched = async (find: () => Promise<Offer[]>) => {
  try {
    return await find()
  } catch (error) {
    if (!(error instanceof Unsent)) throw error
    throw slowPhone(error)
  }
}
