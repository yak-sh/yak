import type { Bundle } from '@yaks/graph'
import { consentEid } from '@yaks/phone'
import { mobile } from '@yaks/phone/mobile'
import { refuse } from '@yaks/tools/arguments'

/** The consent box's words, kept with each person who agreed to them. */
export let CONSENT =
  "I agree to receive texts from yaks.app: my Operator's answers when I text it, its alerts about my space (when it finishes a change, needs an answer from me, or something needs me) and reminders from apps I build. Message frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help. Terms: https://yaks.app/terms Privacy: https://yaks.app/privacy. Agreeing isn't required to use yaks.app."

/**
 * The directory rows that agree to texts at `number` from the Operator of
 * `space`: the person's `phone{number}` and their `sms_consent`. A number
 * that is empty or not a US mobile is refused; only `stopping` stops texts.
 *
 * ```ts
 * import { equal, throws } from '@yaks/testing'
 * import { texts } from './consent.ts'
 * let [phone] = texts('ana', '(269) 555-0142', true, '2026-11-04T00:00:00Z')
 * equal(phone, { entity: { eid: 'ana' }, phone: { number: '+12695550142' } })
 * throws(() => texts('ana', '555-0142', true))
 * throws(() => texts('ana', '', true))
 * throws(() => texts('ana', '269-555-0142', false))
 * ```
 */
export let texts = (
  person: string,
  number: string,
  agreed: boolean,
  at = new Date().toISOString(),
  space?: string,
): Bundle[] => {
  let e164 = mobile(number)
  if (!e164) {
    throw refuse(
      'arguments',
      'Enter a US mobile number with its area code, like 269-555-0142.',
    )
  }
  if (!agreed) {
    throw refuse(
      'arguments',
      'Tick the box to agree to texts.',
    )
  }
  return [
    { entity: { eid: person }, phone: { number: e164 } },
    {
      entity: { eid: consentEid(person) },
      sms_consent: {
        person,
        consent: CONSENT,
        at,
        ...(space ? { space } : {}),
      },
    },
  ]
}
