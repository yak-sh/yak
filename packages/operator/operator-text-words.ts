// The fixed words of the Operator's texts: its campaign's (T-134538), and how
// a text is signed.
import { CONSENT } from '@yaks/identity/consent'
import { agreeing } from '@yaks/phone/consent-rows'
import type { Space } from '@yaks/platform/directory-types'

/** The rows that agree to texts under the consent box's words. */
export let texts: ReturnType<typeof agreeing> = agreeing(CONSENT)

/** The campaign's words (T-134538): the text sent when someone agrees on the
 * Operator page, and the answers to START, STOP and HELP. */
export let REPLIES: Record<'welcome' | 'start' | 'stop' | 'help', string> = {
  welcome:
    "yaks.app: Welcome! Text your Operator at this number anytime. You'll get its answers and its alerts about your space; message frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help. Terms: https://yaks.app/terms",
  start:
    "yaks.app: You're subscribed to texts with your Operator: its answers and its alerts about your space. Message frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help.",
  stop:
    'yaks.app: You are unsubscribed and will get no more texts. Reply START to subscribe again.',
  help:
    'yaks.app: Text your Operator at this number. For help, email hello@yaks.app. Msg & data rates may apply. Reply STOP to opt out.',
}

/** What the Operator's first answer to a text that signed someone up says
 * after its sign-off, so the brand (in the sign-off), STOP and HELP are in
 * the first text they get. */
export let DISCLOSURE: string =
  'Msg & data rates may apply. Reply STOP to opt out, HELP for help.'

/** A text's sign-off: the Operator's name, and the brand. */
export let textSigned = (space: Pick<Space, 'operator'>): string =>
  `— ${space.operator}, yaks.app`
