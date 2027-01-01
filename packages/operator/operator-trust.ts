// What the words of each channel may do: whose authority they carry, which
// turns hold back tools or wait for a tap, and which answers alert nobody.
import { CallError } from '@yaks/tools/errors'
import { EVENT } from './operator-event.ts'
import { HANDOFF } from './operator-handoff.ts'
import { BROWSER_VOICE } from './operator-voice.ts'

/** How words came, as their request says it. */
export type Came = {
  channel: string
  address?: string
  via?: string
  attested?: boolean
}

/** The chat platforms the host hears voice rooms on, by name. */
export type Rooms = { has: (via: string) => boolean }

/** The channel another person's conversation is woken on by a note one of
 * the Operator's sessions sent it (operator-session-send.ts). */
export let THREAD: string = 'thread'

/** The channel an app page's code sends words on for its signed-in reader
 * (app-operator.ts `send`): the app's words, which the person may never have
 * seen. Their own note from the page's corner comes from yaks.app, on
 * `chat`. */
export let PAGE: string = 'page'

/** The channel of a person's comment on the task their session holds, or one
 * started for it: their own words, signed in. Another member's comes on
 * {@link THREAD}. */
export let COMMENT: string = 'comment'

/** The channel an answer to feedback comes on (support-reply.ts): words for
 * the Operator, never drawn to its person (operator-draw.ts). */
export let SUPPORT_CHANNEL: string = 'support'

/** The channels someone who does not write in the space arrives on: a letter
 * or a text of theirs (`letter`, `texted`), answering one the Operator sent
 * them, which it names (`about`), or written to the space's own address or
 * number (./operator-letters.ts, ./operator-signup.ts `textRoute`); a sign-up by
 * text; and a group text, whose conversation is the guest's who stands for
 * the group. Their conversation has only their permissions (operator-runtime.ts
 * `roster`), and the space's guest helper answers it (./operator-telling.ts `outside`). */
export let ANSWERING: Set<string> = new Set([
  'letter',
  'texted',
  'signup',
  'group',
])

/** Whether someone with no seat in the space is answered where their words
 * came: on the channels of {@link ANSWERING}, and on a phone call. A call
 * stays out of that set, whose every turn is a guest's, since members call
 * the same numbers. */
/// answersGuests({ channel: 'voice', via: 'telnyx' }) -> true
/// answersGuests({ channel: 'chat' }) -> false
export let answersGuests = ({ channel, via }: Came): boolean =>
  ANSWERING.has(channel) || channel == 'voice' && via != BROWSER_VOICE

/** The channels whose turn's answer alerts nobody: what it tells its person
 * it sends with notification_send, so it holds that tool from its first ask
 * (operator-runtime.ts `roster`), as a scheduled helper does. */
export let UNTOLD: Set<string> = new Set([
  COMMENT,
  'decision',
  SUPPORT_CHANNEL,
  'machine',
  'tasks',
  'wake',
  'subscription',
  'escalated',
  'error',
  EVENT,
  THREAD,
])

/** Platform deliveries whose payload can contain someone else's words. */
export let REPORTED: Set<string> = new Set(['subscription', 'error'])

/** Data that cannot wake a personal-plan run stays at its source. */
export class PersonalInput extends CallError {
  constructor() {
    super(
      'access',
      "That session runs on its person's own machine and plan, so only " +
        'they can give it words. Comment on its task instead: it can read ' +
        'the comment there.',
    )
  }
}

/** The channels whose words carry no authority of anyone in the space,
 * because someone outside it can choose them: the rows a subscription saw
 * change (what visitors wrote) and a break (whose message a visitor's request
 * or an app's code can shape), a note another person's thread sent
 * (operator-session-send.ts), which is not this person's, and what an app's page
 * sent for its reader (`PAGE`), which its code chose: the rule an app's
 * worker's words (`app`) and a tool's answer (operator-runtime.ts `OWN_WORDS`) keep,
 * heard unless they are the platform's own. The turn they start holds what cannot take the
 * space's data past the person it works for (operator-runtime.ts `roster`): its
 * reads, telling that person, and for a break changing and releasing the app
 * that broke. The person's own words next give the turn after them all of
 * their tools again, as they do after a tool's answer that was `heard`. What
 * a stranger's conversation raised (`escalated`) is not among them: it is
 * the helper's own short request, decided as the Operator's work for the
 * person with their tools, whose privileged acts wait for their tap, as on
 * every channel of `RELAYED` (T-2079, T-3155). */
export let HEARSAY: Set<string> = new Set([
  ...REPORTED,
  THREAD,
  PAGE,
])

/** The channels whose words are someone else's ask, carried to the person:
 * what a stranger's conversation raised (`escalated`), what another space's
 * Operator handed over, what an app's code or the person's machine told, an
 * event in the space (a buyer's name and address can be in it), and every
 * channel of `HEARSAY`. A privileged act of a turn they start waits for the
 * person's tap (./operator-steering.ts `steering`). */
export let RELAYED: Set<string> = new Set([
  SUPPORT_CHANNEL,
  'tasks',
  'escalated',
  HANDOFF,
  'app',
  'machine',
  EVENT,
  ...HEARSAY,
])

/** The channels whose sender is known only by the number they texted from,
 * which anyone can fake, and whose turns are read-only: RCS, left as it was
 * when SMS moved to {@link SMS}. A member's turn on one holds what a turn on
 * `HEARSAY` does, and its answer goes by text to that number, so whoever
 * faked it reads nothing of it. What changes the space or sends elsewhere
 * waits for them where they are signed in: their chat, which a link in the
 * answer opens signed in (operator-texts.ts `signingIn`), or a letter that
 * passes DMARC (./operator-letters.ts). */
export let UNPROVEN: Set<string> = new Set(['rcs'])

/** SMS: a text to a number of ours, and a reply to a text the Operator sent.
 * A text carries no carrier's mark of who sent it, so anyone can show a
 * member's number; but only the member's phone reads what is texted back. A
 * member's SMS turn holds their tools, and its privileged acts wait for a tap
 * on a link texted to that number ({@link confirmOf},
 * ./operator-approval-answer.ts). SMS only: RCS stays in `UNPROVEN`, and it,
 * iMessage or any channel that comes to carry proof of its sender opts out of
 * both by joining neither. */
export let SMS: Set<string> = new Set(['text', 'texted'])

/** How far a turn's channel holds back its tools: read-only, then each
 * privileged act waiting for a tap, then none. */
export let strictness = (channel = ''): number =>
  HEARSAY.has(channel) || UNPROVEN.has(channel)
    ? 2
    : RELAYED.has(channel)
    ? 1
    : 0

/** The number the links a turn's privileged acts wait on are texted to: its
 * sender's, on an SMS or a call, where a link said aloud or in a text's
 * answer would reach nobody signed in. */
export let confirmOf = (
  request: Came,
  rooms: Rooms,
): string | undefined =>
  SMS.has(request.channel) ||
    request.channel == 'voice' && request.via != BROWSER_VOICE &&
      !rooms.has(request.via ?? '')
    ? request.address
    : undefined

/** The number that alone says who sent a request's words, which anyone can
 * show: an SMS's, a call's the carriers did not vouch for, or RCS's. Its
 * words keep it as `unverified{number}` in the conversation. */
export let unverifiedOf = (
  request: Came,
  rooms: Rooms,
): string | undefined =>
  SMS.has(request.channel) || UNPROVEN.has(request.channel) ||
    (request.channel == 'voice' && request.via != BROWSER_VOICE &&
      !request.attested && !rooms.has(request.via ?? ''))
    ? request.address
    : undefined

/** Whether words on `channel` are proven the person's own, so their turn
 * reaches the servers they connected: not a reply from someone outside the
 * space ({@link ANSWERING}) nor a text, whose number anyone can show
 * ({@link UNPROVEN}). */
export let proven = (channel: string): boolean =>
  !ANSWERING.has(channel) && !UNPROVEN.has(channel)

/** Whether the person's own words on `channel` can name their account: it is
 * an authenticated one, or one of the chat `rooms`. */
export let naming = (channel = '', rooms: Rooms): boolean =>
  ['chat', 'email', 'update', 'connector'].includes(channel) ||
  rooms.has(channel)
