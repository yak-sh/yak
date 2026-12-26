// A typed number in the form `phone{number}` keeps, checked against
// libphonenumber's mobile metadata: a module of its own, so what imports the
// rest of @yaks/phone (a sender's statuses, a received text) never loads it.

import { parsePhoneNumberFromString } from 'libphonenumber-js/mobile'
import { addressed } from './call.ts'

/** A directory number in E.164 form, including landlines and other countries.
 * Unqualified numbers are interpreted in the US. */
/// e164('(269) 555-0142') -> '+12695550142'
/// e164('+44 20 7946 0018') -> '+442079460018'
/// e164('555-0142') -> null
export let e164 = (typed: string): string | null => {
  let number = parsePhoneNumberFromString(typed, 'US')
  return number?.isPossible() ? number.number : null
}

/**
 * A US mobile number in E.164 form, or null when `typed` is not one.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { mobile } from '@yaks/phone/mobile'
 * equal(mobile('(269) 555-0142'), '+12695550142')
 * equal(mobile('+1 269 555 0142'), '+12695550142')
 * equal(mobile('555-0142'), null)
 * equal(mobile('(069) 555-0142'), null)
 * equal(mobile('(876) 555-0142'), null)
 * equal(mobile('(900) 555-0142'), null)
 * equal(mobile('(530) 555-0142'), '+15305550142')
 * equal(mobile('(851) 555-0142'), null)
 * equal(mobile('(299) 555-0142'), null)
 * equal(mobile('(800) 555-0142'), null)
 * equal(mobile('(416) 555-0142'), null)
 * equal(mobile('(787) 555-0142'), '+17875550142')
 * equal(mobile('+44 7700 900123'), null)
 * ```
 */
export let mobile = (typed: string): string | null => {
  let number = parsePhoneNumberFromString(typed, 'US')
  return number?.isValid() && US.has(number.country) ? number.number : null
}

// The regions that are a place in the US: the states and the territories.
// Everything else sharing +1 is refused: Canada, the Caribbean and Atlantic
// countries, and through libphonenumber's mobile metadata toll-free,
// premium-rate 900, the other non-geographic codes, N11 and codes not yet
// assigned. A text to the Caribbean or to 900 costs many times a US text and
// is what SMS pumping walks.
let US = new Set<string | undefined>(['US', 'PR', 'VI', 'GU', 'AS', 'MP'])

/**
 * Where a number is from, as its numbering plan says: its country, and its
 * area code where the plan has them (+1, the North American plan). Nothing
 * for a number with no place, a toll-free one say.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { dialing } from '@yaks/phone/mobile'
 * equal(dialing('+12695550142'), { country: 'US', area: '269' })
 * equal(dialing('+14165550142'), { country: 'CA', area: '416' })
 * equal(dialing('+18005550142'), {})
 * equal(dialing('+33612345678'), { country: 'FR' })
 * ```
 */
export let dialing = (number: string): { country?: string; area?: string } => {
  let parsed = parsePhoneNumberFromString(number)
  let country = parsed?.country
  if (!parsed || !country) return {}
  return parsed.countryCallingCode == '1'
    ? { country, area: parsed.nationalNumber.slice(0, 3) }
    : { country }
}

/** The number a SIP header names: `"Ana" <sip:+12695550142@host>;tag=…`. */
/// numberIn('"Ana" <sip:+12695550142@sip.telnyx.com>;tag=1') -> '+12695550142'
/// numberIn('<sip:12695550142@10.0.0.1>') -> '+12695550142'
/// numberIn('<sip:anonymous@x>') -> null
/// numberIn('"sip:+12695550142@x" <sip:+12695550199@x>') -> '+12695550199'
export let numberIn = (header = ''): string | null =>
  mobile(/^sips?:([+\d]+)@/i.exec(addressed(header) ?? '')?.[1] ?? '')
