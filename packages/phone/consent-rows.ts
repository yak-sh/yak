import type { Bundle } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'

import { mobile } from './mobile.ts'
import { consentEid } from './text.ts'

/**
 * The rows that agree to texts at `number`, under the consent box's `words`:
 * the person's `phone{number}` and their `sms_consent`, for the space they
 * agreed at, if one. A number that is empty or not a US mobile is refused;
 * only `stopping` stops texts.
 *
 * ```ts
 * import { equal, throws } from '@yaks/testing'
 * import { agreeing } from '@yaks/phone/consent-rows'
 * let texts = agreeing('I agree to receive texts.')
 * let [phone] = texts('ana', '(269) 555-0142', true, '2026-11-04T00:00:00Z')
 * equal(phone, { entity: { eid: 'ana' }, phone: { number: '+12695550142' } })
 * throws(() => texts('ana', '555-0142', true))
 * throws(() => texts('ana', '', true))
 * throws(() => texts('ana', '269-555-0142', false))
 * ```
 */
export let agreeing = (words: string): (
  person: string,
  number: string,
  agreed: boolean,
  at?: string,
  space?: string,
) => Bundle[] =>
(person, number, agreed, at = new Date().toISOString(), space) => {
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
        consent: words,
        at,
        ...(space ? { space } : {}),
      },
    },
  ]
}
