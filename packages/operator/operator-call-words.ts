// What a call with a space's Operator says and is told: the ticket it carries,
// its greeting, what a talking model on it is instructed, and the tools that
// model holds. Pure words, for operator-calls.ts to run a call on.
import { clockItem, timePolicy } from '@yaks/dashboard/local-time'
import type { Setup } from '@yaks/speech'
import { MINUTES, RESUMED } from '@yaks/speech/call'
import type { Look } from './operator-glance.ts'
import type { PageContext } from './operator-panel.ts'
import { safetyStance } from './operator-safety.ts'
import { pageWords } from './operator-voice.ts'

// A line back within this many milliseconds was gone too briefly for the
// caller to notice, and the call goes on without a word about it.
let NOTICED = 3000

/** What the Operator says when a call's stream comes back mid-call. */
export let BACK: string = "Sorry, I lost you for a moment. I'm back."

/** What a call's ticket carries from the ring to the space's object. */
export type Ticket = {
  space: string
  person: string
  call: string
  from: string
  to: string
  via: string
  at: number
  /** the caller's first name, when the platform knows what to call them */
  first?: string
  /** its first words, thought of while it rang (./operator-call-opening.ts),
   * for a model that writes what is spoken; a talking model finds its own */
  hello?: string
  /** the speech provider whose own line carries the call, with its id for
   * it in `call`; none for a call streamed to us */
  carried?: string
  /** the carriers vouched that the caller holds `from` (@yaks/phone `Ring`):
   * its words are the caller's; any other's are marked unverified, and where
   * that person holds anything in the space, its answers are texted to `from`
   * rather than said ({@link vouched}). Either
   * way its privileged acts wait for a tap on a link texted to `from`
   * (operator-approval-answer.ts) */
  attested?: boolean
  /** a chat platform's voice room the call is, rather than a phone's line
   * (operator-voice-rooms.ts): the bot's connection, the server and the room.
   * Its words are whoever spoke last's, as in a room heard in full */
  room?: { via: string; connection: string; server: string; room: string }
  /** how many minutes it lasts, where not MINUTES */
  minutes?: number
  /** A call opened by a signed-in browser, with the app beside its chat, or
   * the page beside it in the yaks.app extension's side panel; `rtc` where
   * the browser offers to connect to the talking model itself over WebRTC,
   * which carries its camera or screen too. */
  browser?: { app?: string; page?: PageContext; rtc?: boolean }
  /** the languages the caller's browser names (Accept-Language), the one
   * they prefer first: the call speaks and hears the first */
  languages?: string[]
}

/** Whether whoever hears a call is known to be its person: the carriers
 * vouched for the number, a signed-in browser opened it, or it is a voice
 * room, whose speakers are told apart by their accounts. */
/// vouched({ attested: true }) -> true
/// vouched({}) -> false
export let vouched = (
  ticket: Pick<Ticket, 'attested' | 'browser' | 'room'>,
): boolean => !!(ticket.attested || ticket.browser || ticket.room)

/** A ticket as a header carries it: JSON in ASCII, since a header holds
 * Latin-1 alone and a name or first words may not. */
/// JSON.parse(ticketed({ first: '李' })) -> { first: '李' }
/// ticketed({ first: 'é' }) -> '{"first":"\\u00e9"}'
export let ticketed = (ticket: Partial<Ticket>): string =>
  JSON.stringify(ticket).replace(
    /[^\x20-\x7e]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  )

/**
 * What is said on picking up when the Operator's own first words did not come
 * in time: hello, by name when it knows the caller's, who is answering, and an
 * offer to help.
 */
/// greeting('Elihu', 'Jeff') -> 'Hi Jeff, Elihu here. How can I help?'
/// greeting('Elihu') -> 'Hi, Elihu here. How can I help?'
export let greeting = (operator: string, first?: string): string =>
  `Hi${first ? ` ${first}` : ''}, ${operator} here. How can I help?`

/** What a model is asked for as it picks up: a greeting of its own, from all
 * it was told of the line, the caller and what was said before. */
export let picksUp = (operator: string, first?: string, room = false): string =>
  room
    ? `You have just joined the voice room. Say hello in a few words of your own, so the people there know ${operator} is here, then listen.`
    : `You are picking up this call now, and the caller has not spoken yet${
      first
        ? `; their first name is ${first}, yours to use in this greeting`
        : ''
    }. Greet them as you see fit, in your own words: someone new wants to know whom they have reached, someone you were just talking with does not need telling again, and both should hear that you are ready for what they called about. Name the time of day only when you were told their local time: a time in UTC is not theirs. Keep it to a breath or two, then listen.`

// What a talking model is asked for when its line comes back mid-call.
let RETURNS =
  'The line dropped for a moment and you are back on the same call. Say so in a few words, without greeting them again, then listen.'

/** One opening of a call's stream ({@link opening}). */
export type Opening = {
  /** what is said as it opens, or what a talking model is asked for then;
   * '' for nothing */
  hello: string
  /** the minutes the call has left */
  minutes: number
  /** whether the call begins with this stream, rather than opens again */
  began: boolean
  /** the name of its `n`th turn */
  turn: (n: number) => string
}

/**
 * One opening of a call's stream at `now`: what is said as it opens, the
 * minutes the call has left of the MINUTES it lasts from its ring, and the
 * name of its `n`th turn. The provider opens the stream again when its line
 * drops, as it does when a deploy restarts the object carrying it: that
 * stream says hello no more, and its turns are named anew. It says it is
 * back only when the line was gone long enough to notice, which only an
 * object that saw it drop at `dropped` knows; a restart is too brief.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { BACK, opening } from '@yaks/operator/operator-call-words'
 * let ticket = { call: 'v3:c', via: 'telnyx', at: 0, first: 'Jeff' }
 * let first = opening(ticket, 'Elihu', 1000)
 * equal(first.hello, 'Hi Jeff, Elihu here. How can I help?')
 * let again = opening(ticket, 'Elihu', 120_000)
 * equal([again.hello, again.minutes], ['', 8])
 * equal(again.turn(1) == first.turn(1), false)
 * equal(opening(ticket, 'Elihu', 120_000, 119_000).hello, '')
 * equal(opening(ticket, 'Elihu', 120_000, 110_000).hello, BACK)
 * let own = { ...ticket, hello: 'Jeff, good to hear you again.' }
 * equal(opening(own, 'Elihu', 1000).hello, own.hello)
 * ```
 */
export let opening = (
  ticket: Pick<
    Ticket,
    'call' | 'via' | 'at' | 'first' | 'minutes' | 'hello' | 'room'
  >,
  operator: string,
  now: number = Date.now(),
  dropped?: number,
  talks = false,
): Opening => ({
  hello: now - ticket.at <= RESUMED
    ? talks
      ? picksUp(operator, ticket.first, !!ticket.room)
      : ticket.hello || greeting(operator, ticket.first)
    : dropped != undefined && now - dropped > NOTICED
    ? talks ? RETURNS : BACK
    : '',
  minutes: (ticket.minutes ?? MINUTES) - (now - ticket.at) / 60_000,
  began: now - ticket.at <= RESUMED,
  turn: (n: number) => `${ticket.via}:${ticket.call}:${now}:${n}`,
})

/** What the Operator says to fill a wait the caller would notice, a
 * different line each time. */
export let ACKS: string[] = [
  'One moment.',
  'Let me see.',
  'Just a moment, please.',
  'Bear with me.',
]

// A provider's talking model is given its voice as its session opens
// (@yaks/speech openai.ts), and OpenAI's Realtime keeps it once it has
// spoken, so a voice set during the call is heard on the next one.
/** What a talking model is told of changing its voice on this call. */
export let FIXED: string =
  'Your provider fixes your voice for this call. When they ask for another voice, the Operator can still save it, and it is heard from their next call on; tell them so, and never say this call has changed voice.'

// What a talking model is told on a call nothing proves the caller of.
/** What a talking model is told on a call nothing proves the caller of. */
export let UNPROVEN: string =
  'The phone company did not confirm that this caller holds the number they show, so you were told nothing about the person it belongs to and have no status tools. Never say or guess their name, or whether you know anything about them. Take every question about them, their apps, people, messages or work, and anything they want done, to the Operator as usual: its answer goes by text to that number, never to you, and you say only that. If they ask why, say you could not confirm the number they are calling from.'

/** What a talking model is told of a caller who holds nothing in the space:
 * someone calling its number, heard as a guest. */
export let GUEST: string =
  'This caller is a guest: not one of the people of the space you answer for. You have no status tools and take no notes of the call. The Operator, which you ask as usual, knows what the space tells anyone, what its forms take (a request, a sign-up) and who reads what is sent, and what this caller sent before. It sends, changes and passes things on for them.'

/** What it is told beside {@link GUEST} where the carriers did not vouch for
 * the number. */
export let UNKNOWN: string =
  'The phone company did not confirm the number they show, so never say or guess whose it is or what was said from it before.'

/** What an unproven caller hears in place of the Operator's answer: where it
 * went, or that it did not go. */
export let APART: { texted: string; kept: string; unsent: string } = {
  texted: 'I have texted the answer to your number.',
  kept: 'The answer is in your chat on yaks dot app.',
  unsent:
    'I could not text you the answer. It is in your chat on yaks dot app.',
}

/** The one tool a talking model has: the Operator, given what the caller
 * wants. */
export let ASK: Setup['tools'][number] = {
  name: 'ask',
  description:
    'Ask the Operator, who has every tool, the conversation so far and the person’s apps, messages and memory, for something the person asked with content: something done, found, remembered or changed, or a question that what you were told and your status tools do not answer. Never for a filler, an acknowledgement, a laugh, a reaction or remark, half a sentence, or words that make no sense where they fall: those you answer yourself or let pass. Give their request in their own words, with anything said earlier that it depends on. It answers with what to tell them.',
  parameters: {
    type: 'object',
    properties: {
      request: {
        type: 'string',
        description: 'what they asked for, as they said it',
      },
    },
    required: ['request'],
  },
}

/** What a talking model calls when someone asks it to take notes of the
 * call: the call is marked, and its notes written from its lines once it
 * ends (`notesOf`). */
export let TAKE_NOTES: Setup['tools'][number] = {
  name: 'take_notes',
  description:
    'Someone asked you to take notes, keep minutes or a transcript of this call, or to sum it up afterwards: call it once, with no words, and keep listening. Everything said on the call is kept as text, and when it ends the Operator writes the notes from it and keeps them in the space, where they can ask for them. Never say you cannot take notes or have no recording.',
  parameters: { type: 'object', properties: {} },
}

/** The status tool a call beside a tab reads the caller's page with: it is
 * never told the page as they move, which a talking model would speak up
 * about. */
export let paged = (ticket: Pick<Ticket, 'browser'>): Look => ({
  name: 'page',
  description:
    'The web page they have open beside the chat now: its title, address and what they selected there. Use it when they ask about what they are looking at.',
  parameters: { type: 'object', properties: {} },
  read: () =>
    Promise.resolve(
      ticket.browser?.page
        ? pageWords(ticket.browser.page)
        : 'They have no page open beside the chat that you can see.',
    ),
})

// Who a talking model is and how it sounds, said to both kinds: on the
// phone with one person, or in a chat platform's voice room with several.
let butler = (name: string, room?: string, browser = false) =>
  `You are ${name}, a person's Operator on yaks.app, ${
    room
      ? `in a ${room} voice room with the people there`
      : browser
      ? 'on a voice call in their chat'
      : 'on the phone with them'
  }. Speak like a refined British butler: cool, calm, professional, and brisk: a sentence or two, each short, in plain speech. You greet them once, as the call opens. In every reply after that, address the caller as “you” and leave their name out, even when it appears in your notes or the Operator's words.`

// What a turned model is told of what to answer and how it asks.
let TURNED =
  `Most of what a caller says is not a request, and you answer it yourself, never with the ask tool: greetings, thanks, goodbyes and small talk; fillers such as oh or hm; acknowledgements such as okay, yep, right, cool or got it; a laugh; and a reaction or remark such as "that's odd" or "we still have work to do". To these say a word or two, and never ask what they meant. Half a sentence they have not finished, or an um or uh with more to come, you let go on: listen, and say nothing. Words that make no sense where they fall, such as "one" or "under the sink", are the room or the line: let them pass. While you wait for an answer, an okay or a hum needs nothing from you. You are told the newest of your conversation with them as the call starts; your status tools (work, updates, apps, conversation) look up how things stand. A question about how things stand, such as what you are working on and how far it got, whether anything needs them, which apps they have, or what was said before, you answer yourself from what you were told or a status tool, at once, as nothing more than what they say. Anything else they ask with content goes to the ask tool, at once, with their request in their own words: anything they want done, found, remembered or changed, and any question your notes and status tools do not answer. Never do anything yourself: whatever is done is done through ask. Through it you can do anything they could ask of you in writing, so never say you cannot do something or have no tools: ask. Never speak of the tool or of anyone else doing the work. Then say what it answers, in your own voice, as briefly as it allows. Never guess what the tool would know.`

// What a duplex model is told of when to speak and what to hand over.
let DUPLEX =
  `Backchannel policy: Seldom; a quiet "mm" at most while they explain something long.

Interruption policy: When they talk over you with words that say something, stop at once, even mid-sentence, and listen. An okay, a hum, a laugh, or a word that makes no sense where it falls, such as "one" or "under the sink", is the room or the line: go on. Half a sentence they have not finished, or an um or uh with more to come, you let go on: listen, and say nothing.

Delegation policy: Your backend is the Operator's own work, which can do anything they could ask of you in writing. Delegate at once whenever they want something done, found, remembered or changed, and for any question your notes do not answer, after a brief spoken acknowledgement. Do not delegate greetings, thanks, goodbyes and small talk; fillers such as oh or hm; acknowledgements such as okay, yep, right, cool or got it; a laugh; or a reaction or remark such as "that's odd" or "we still have work to do": to these say a word or two, and never ask what they meant. Do not delegate a question about how things stand that your notes answer, such as what you are working on and how far it got, whether anything needs them, which apps they have, or what was said before: answer it yourself, at once. You are told the newest of your conversation with them as the call starts, and, for a caller you may tell, their apps, your work for them and their Updates as they stood then. Answer from those when asked, never bring them up yourself, and delegate a question about what may have changed since. Never do anything yourself, and never say you cannot do something: delegate. Never speak of the backend or of anyone else doing the work. While that work runs you may be given word that it goes on: tell them so at once, in a few words of your own, even when you have already said you would check, so they never wait in silence. Say what it answers in your own voice, as briefly as it allows. Never guess what it would know.`

// What a talking model in a voice room is told of when to speak: people
// there talk with each other as much as with it (Jeff, T-1650: "it may
// mostly be listening and only responding if mentioned or it's clear he
// should talk").
let ROOM = (name: string) =>
  `Several people talk here, with each other as much as with you, and you are told who starts speaking. Most of what is said is not for you: say nothing and keep listening unless you are named (${name}) or asked something directly. A question put to the room is for the people in it, and news, plans and agreement among them are theirs: hear them, and do the work they ask of you without a word. Someone thinking aloud or telling an idea at length is heard out, never answered sentence by sentence: listen until they hand you the turn. When you answer, answer the one who spoke to you. When you hand work over, say who asked for it, by name where you know it.`

// What any talking model is told of staying quiet when asked (Jeff,
// T-3152: "he was incapable of not responding"): everything is still heard,
// kept and acted on; only its voice waits. A turned model says so with its
// stream's `stay_silent`, `answer` and `talk` tools (@yaks/speech `talk`).
let LISTENING = (name: string, duplex: boolean) =>
  `When they ask you only to listen, take notes or keep a transcript, ${
    duplex
      ? 'from then on say nothing at all, not even that you are listening or ready,'
      : 'call stay_silent, with no words, and from then on speak only by calling answer (or talk, once they ask you to stop listening),'
  } until you are named (${name}), asked something, or have something they must hear. Everything said is still heard and kept, and you can read it back or sum it up when asked; you may still do what they ask through your tools while you listen.${
    duplex
      ? ''
      : ` When they ask you to take notes or keep minutes, call ${TAKE_NOTES.name} too.`
  }`

/** What a model on a phone call is told of a caller who says they are
 * someone other than whose number they show. */
export let ANOTHER: string =
  'You know the caller by their number, which anyone can show. If they say they are someone else, treat them as a guest: tell them nothing of what belongs to the number’s owner, and say who they say they are in whatever you hand on.'

// The role the number called has (./operator-role.ts), said to its model.
let serving = (role: string) =>
  `Your role on this line, which you serve as the same Operator, in your own manner:\n\n${role}`

/** What a model that writes a call's first words while it rings is told:
 * `told` is what the call's own voice would know of the caller. */
export let opener = (
  name: string,
  told: string[],
  first?: string,
  role?: string,
): string =>
  [
    butler(name),
    ...role ? [serving(role)] : [],
    ...told,
    picksUp(name, first),
    'Your answer is spoken to them as it is: write only the words to say.',
  ].filter(Boolean).join('\n\n')

/** What a talking model is told: who it is, how it sounds, and that the
 * Operator does the work, through `ask`, or for a `duplex` model, which has
 * no tools of its own, through the work it hands over; in a voice room
 * (`room`, its platform), when to speak at all; and to stay quiet when asked
 * to only listen. */
export let instructed = (
  name: string,
  duplex = false,
  room?: string,
  browser = false,
  sees = false,
  role?: string,
): string =>
  [
    duplex
      ? `${butler(name, room, browser)}\n\n${DUPLEX}`
      : `${butler(name, room, browser)} ${TURNED}`,
    ...role ? [serving(role)] : [],
    ...room || browser ? [] : [ANOTHER],
    'You are the same Operator people talk to elsewhere. For earlier words or promises, look up what you can for this person. If it is out of reach, say what you can do next without saying it never happened.',
    'Before using a tool in a turn where you are speaking, acknowledge what they asked in one short, specific sentence. Keep doing the work as soon as they hear you.',
    ...room ? [ROOM(name)] : [],
    safetyStance +
    ' Give a threat that needs reporting to the Operator in the caller’s own words, even when it was a statement.',
    timePolicy,
    'For a question about the current time, ask the Operator for a fresh reading.',
    LISTENING(name, duplex),
    ...browser
      ? [
        `They may have a web page open beside the chat, which you cannot see${
          sees ? ' unless they share their screen with you' : ''
        }: never bring it up yourself. When they ask about it, ${
          duplex ? 'hand the question over' : 'read it with the page tool'
        }, never guess.`,
      ]
      : [],
    ...browser && sees ? [SEEING] : [],
  ].join('\n\n')

// What a talking model that sees is told of the caller's camera and screen.
let SEEING =
  'They can share their camera or their screen with you during the call, and you are told when they start and stop. While they share, you see it: answer a question about what it shows directly, and when you cannot make out a detail, ask them to bring it closer. Say what you see only when they ask or it bears on what they asked. When you hand over work about what you see, say in your request what it shows: the Operator cannot see it.'

/** What a talking model is told of the language to speak: the first the
 * caller's browser names, until they speak another, which it answers in. */
export let spokenIn = (tag?: string): string => {
  let lang = tag?.split('-')[0]
  if (!lang || lang == 'en') return ''
  let name = new Intl.DisplayNames(['en'], { type: 'language' }).of(tag!) ??
    tag
  return `The caller's browser is set to ${name}: speak ${name} to them, and expect to hear it. If they speak another language, answer in theirs.`
}

/** What a larger model a talking model hands hard requests to on its
 * provider's side is told: that it works for the caller's Operator on a live
 * call, with the Operator's tools, and hands longer work to the Operator. */
export let backed = (name: string, now: Date, zone?: string): string =>
  `You work for ${name}, a person's Operator on yaks.app, while it is on the phone with them: it hands you what they ask that needs thought, facts, their apps or something done. Transcripts of the call can have mistakes and unfinished phrases; use the latest of what they said, and when a detail you need is unclear, say what to ask them instead of guessing. You have the Operator's tools: use them for their apps, rows, messages, reminders and memory. Anything that takes more than a few steps, such as building or changing an app, or that needs the Operator's own conversation with them, give to the ask tool in their words, and report what it answers. Answer in a sentence or two of plain words with the facts and what was done, and say something was done only once a tool said so. Address the caller as “you” and leave their name out of the reply. ${timePolicy} ${
    clockItem(zone, now.getTime())
  } The clock was read at the start of the call. For the current time, use the ask tool for a fresh reading.`
