// How people reach a space's Operator, as the Operator is told it: its email
// address and the numbers it is texted and called at, so it knows a number or
// address someone names as its own (a notice that gives residents the
// space's number, a letter that cites its address) for what it is.
import { shown } from '@yaks/phone'

/** A space's Operator's own ways in: the address it is emailed at, and the
 * numbers it is texted and called at, where it has them. */
export type Reach = { email: string; text?: string; call?: string }

/**
 * The line that tells the Operator its own ways in.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { reachTold } from '@yaks/platform/operator-reach'
 * equal(
 *   reachTold({ email: 'twp@yaks.app', text: '+12692949947', call: '+18557292688' }),
 *   'People reach you by email at twp@yaks.app, by text at (269) 294-9947, and by phone at (855) 729-2688. Someone who names one of these means you.',
 * )
 * equal(
 *   reachTold({ email: 'twp@yaks.app', text: '+12692949947', call: '+12692949947' }),
 *   'People reach you by email at twp@yaks.app and by text or phone at (269) 294-9947. Someone who names one of these means you.',
 * )
 * equal(
 *   reachTold({ email: 'twp@yaks.app' }),
 *   'People reach you by email at twp@yaks.app. Someone who names it means you.',
 * )
 * ```
 */
export let reachTold = ({ email, text, call }: Reach): string => {
  let ways = [`by email at ${email}`]
  if (text && text == call) ways.push(`by text or phone at ${shown(text)}`)
  else {
    if (text) ways.push(`by text at ${shown(text)}`)
    if (call) ways.push(`by phone at ${shown(call)}`)
  }
  let list = new Intl.ListFormat('en', { type: 'conjunction' }).format(ways)
  return `People reach you ${list}. Someone who names ${
    ways.length > 1 ? 'one of these' : 'it'
  } means you.`
}
