// Calls: calling the platform's number reaches the person's Operator by voice
// (T-136828, D-136811). The number is PHONE_SENDER's, so texting and calling
// share it; its voice connection is the Telnyx Call Control application
// "yaks.app Operator", whose webhook is `/telnyx/webhook`. The provider rings the webhook its texts post to (`rang`); a
// person the platform knows by that number is answered with the call's audio
// streamed both ways to `/<via>/stream`, which carries a sealed ticket to the
// space's Builder object, where the Operator runs (`answering`).
//
// The Operator's setup (speech.ts `setupOf`: its voice, which names the
// provider, and the model that answers) says how the call runs, the same for
// every provider. Around the Operator's own model (`converse`), the provider
// hears the caller a turn at a time, each turn goes to their one conversation
// as the `voice` channel, and what the Operator writes is spoken a sentence
// at a time as it is written (`typed`). With a model that hears and speaks
// itself (`talking`), the call's audio goes to that model, which answers
// small talk itself and asks the Operator, through the same conversation,
// for anything it does or knows. Every line said on it is kept in that
// conversation too, starting no turn (operator.ts `note`): the caller's as
// theirs, and the model's as the Operator's own words.
//
// A call has one greeting (`greeting`), said as it is answered, and the
// caller is heard only once it has played (@yaks/speech `first`), so a hello
// of theirs or the sound of the line picking up is no turn answered with a
// second greeting in other words. Around the Operator's own model it is
// spoken here; a talking model's stream opens on it (`talk`'s `opens`).
//
// Everyone the platform knows by number is answered. Anyone can show a
// member's number, and whoever does hears the call, so one the carriers did
// not vouch for (`vouched`) says nothing private: its voice is told nothing of
// the person and holds no tool that reads, and what the Operator answers is
// texted to the number (`voiced`), which only its own phone reads.
//
// A call lasts at most MINUTES, and what it costs (the line, what was heard
// and what was said) is charged to the space as it goes: what is said as it
// is said, the line and what was heard every CHARGED and as the call ends,
// so an object restarted under a call loses at most that much of its charge,
// and the stream opened again charges only its own.
import { receive } from '@yaks/operator/operator-receive'
import { type Clock, system } from '@yaks/fp'
import { mint } from '@yaks/graph'
import { PLATFORM, SLUG } from '@yaks/platform/names'
import { browserLanguages } from '@yaks/copy'
import type { VoiceLine } from '@yaks/operator/operator-talk'
import { refusedSpend } from '@yaks/billing/standing'
import {
  BROWSER_VOICE,
  browserApp,
  browserLine,
  browserPage,
  callWords,
  pageWords,
  type VoiceState,
} from '@yaks/operator/operator-voice'
import { voiceFeedback } from '@yaks/operator/operator-voice-feedback'
import type { PageContext } from '@yaks/operator/operator-panel'
import { headed } from '@yaks/workerd/upgrade'
import { PROTOCOL } from '@yaks/identity/socket-bearer'
import { protocolled } from '@yaks/identity/socket-door'
import type { Bundle, Comp } from '@yaks/graph'
import { line as q } from '@yaks/query'
import { CallError } from '@yaks/tools'
import { named } from '@yaks/session/turn'
import type { Frame, Line, Ring } from '@yaks/phone'
import {
  type Backend,
  connect,
  type Eagerness,
  first,
  type Fragment,
  heardAs,
  perSecond,
  type Provider,
  type Setup,
  type Socket,
  sounds,
  spokenProse,
  type Talk as Talker,
  talk,
  type Talked,
  talkerOf,
  type Told,
  type Turns,
  turns,
  written,
} from '@yaks/speech'
import { type Directory, directoryOf } from './directory.ts'
import { seatsAs } from '@yaks/member/space-people'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { defect } from '@yaks/workerd/defects'
import { opened, seal } from '@yaks/platform/seal'
import { apex } from '@yaks/platform/host'
import { clockItem, timePolicy } from '@yaks/dashboard/local-time'
import { safetyStance } from '@yaks/operator/operator-safety'
import { countedSpend } from './meter.ts'
import { phoneAt, platformAt } from './phones.ts'
import {
  CALL_MODELS,
  isOn,
  passed,
  paused,
  realtimeSetup,
  setupOf,
  speaking,
  speechOf,
  tied,
  type Upgraded,
  upgrading,
} from './speech.ts'
import type { Operator } from './operator-lent.ts'
import { ownerOf } from '@yaks/operator/operator-access'
import { NOTES, requestId } from './operator-channels.ts'
import { type Look, looks, recentText } from './operator-glance.ts'
import { settingsAt, SPACE } from './build-door.ts'
import { bases, settled } from './operator-persona.ts'
import { keyed } from './platform-keys.ts'

/** The longest a call lasts, in minutes. */
export let MINUTES = 10

// A stream opened this long after the ring is the call's own, opened again
// when its object restarted mid-call; a line that dropped is lost once its
// stream has not opened again for this long.
let RESUMED = 15_000

// A line back within this many milliseconds was gone too briefly for the
// caller to notice, and the call goes on without a word about it.
let NOTICED = 3000

// The calls whose line dropped in this object before they ended, and when:
// each reported as lost unless its stream opens again first.
let away = new Map<
  string,
  { at: number; cancel: () => void }
>()

// A line the provider carries streams audio all the while, silence included;
// one that sent nothing for this many milliseconds was let go without a
// close, as the socket of a stream whose request ended before it was
// answered never closes.
let QUIET = 10_000

// The call each line in this object carries, by the provider's name for the
// call: a line opened again for it ends the one it replaced.
let carried = new Map<string, () => void>()

/** How often a call charges its line and what it heard since it last did, in
 * milliseconds. */
export let CHARGED = 10_000

/** What the Operator says when a call's stream comes back mid-call. */
export let BACK = "Sorry, I lost you for a moment. I'm back."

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
  /** the speech provider whose own line carries the call, with its id for
   * it in `call`; none for a call streamed to us */
  carried?: string
  /** the carriers vouched that the caller holds `from` (@yaks/phone `Ring`):
   * its words are the caller's; any other's are marked unverified, and its
   * answers are texted to `from` rather than said ({@link vouched}). Either
   * way its privileged acts wait for a tap on a link texted to `from`
   * (operator-approvals.ts) */
  attested?: boolean
  /** a chat platform's voice room the call is, rather than a phone's line
   * (chat-voice.ts): the bot's connection, the server and the room. Its
   * words are whoever spoke last's, as in a room heard in full */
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
) => !!(ticket.attested || ticket.browser || ticket.room)

let secretOf = (env: Env) => {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return env.SESSION_SECRET
}

/** Whom a ring reaches: the person the platform knows by the number, in the
 * space they texted in or write in, their own first, while speech (through
 * `provider`, else the Operator's own) is not paused. Null hangs up on them. */
export let reached = async (
  env: Env,
  ring: Pick<Ring, 'from'>,
  provider?: Provider,
) => {
  env = await keyed(env)
  let dir = directoryOf(env.STORE)
  let person = await dir.phoned(ring.from)
  if (!person) return null
  let { spaceFor } = await import('./operator-texts.ts')
  // What to call them is read beside the space, so the ring waits on neither.
  let [name, space] = await Promise.all([
    dir.nameAt(person),
    dir.texting(person).then((t) => spaceFor(env, person, t?.space)),
  ])
  if (!space) return null
  // The provider its voice speaks through, as its persona says.
  let voiced = provider ??
    setupOf(env, await settingsAt(env, space, { person, role: null })).provider
  if (await paused(env, voiced)) return null
  return { person, space, first: name?.trim().split(/\s+/)[0] || undefined }
}

/**
 * What the Operator says on picking up, brisk as a personal assistant: hello,
 * by name when it knows the caller's, who is answering, and an offer to help.
 */
/// greeting('Elihu', 'Jeff') -> 'Hi Jeff, Elihu here. How can I help?'
/// greeting('Elihu') -> 'Hi, Elihu here. How can I help?'
export let greeting = (operator: string, first?: string) =>
  `Hi${first ? ` ${first}` : ''}, ${operator} here. How can I help?`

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
 * import { BACK, opening } from './operator-calls.ts'
 * let ticket = { call: 'v3:c', via: 'telnyx', at: 0, first: 'Jeff' }
 * let first = opening(ticket, 'Elihu', 1000)
 * equal(first.hello, 'Hi Jeff, Elihu here. How can I help?')
 * let again = opening(ticket, 'Elihu', 120_000)
 * equal([again.hello, again.minutes], ['', 8])
 * equal(again.turn(1) == first.turn(1), false)
 * equal(opening(ticket, 'Elihu', 120_000, 119_000).hello, '')
 * equal(opening(ticket, 'Elihu', 120_000, 110_000).hello, BACK)
 * ```
 */
export let opening = (
  ticket: Pick<Ticket, 'call' | 'via' | 'at' | 'first' | 'minutes'>,
  operator: string,
  now = Date.now(),
  dropped?: number,
) => ({
  hello: now - ticket.at <= RESUMED
    ? greeting(operator, ticket.first)
    : dropped != undefined && now - dropped > NOTICED
    ? BACK
    : '',
  minutes: (ticket.minutes ?? MINUTES) - (now - ticket.at) / 60_000,
  /** whether the call begins with this stream, rather than opens again */
  began: now - ticket.at <= RESUMED,
  turn: (n: number) => `${ticket.via}:${ticket.call}:${now}:${n}`,
})

/**
 * A call rang on `via`'s webhook. One to the platform's number from someone
 * it reaches is answered with its audio streamed to `/<via>/stream`; one from
 * anybody else is rejected. A call to any other number is not the
 * Operator's, and is left to ring.
 */
export let rang = async (env: Env, via: string, ring: Ring) => {
  let held = await directoryOf(env.STORE).heldLine(ring.to)
  if (held?.line.trashed || held?.space.trashed) {
    let phone = await phoneAt(env, { via })
    return await phone?.caller?.().reject(ring.id)
  }
  let phone = await phoneAt(env)
  let options = phone?.transport()
  if (options?.via != via || !phone?.caller) return
  // A number it is retiring still answers, as it does a text.
  if (!options.number || !await platformAt(env, ring.to, phone)) return
  let caller = phone.caller()
  let who = await reached(env, ring)
  if (!who) return await caller.reject(ring.id)
  let ticket: Ticket = {
    space: who.space.eid,
    person: who.person,
    call: ring.id,
    from: ring.from,
    to: ring.to,
    via,
    at: Date.now(),
    first: who.first,
    ...ring.attested ? { attested: true } : {},
  }
  let sealed = await seal('call', ticket, secretOf(env))
  await caller.answer(
    ring.id,
    `wss://${apex(env)}/${via}/stream?call=${encodeURIComponent(sealed)}`,
  )
}

/**
 * `GET /<via>/stream`: the provider's WebSocket for a call it was told to
 * stream, carried to the space's object with the ticket the answer sealed.
 * The provider opens it again when the object restarts under it, as a deploy
 * restarts it, for as long as the call may last; a ticket older than that,
 * or not sealed here, opens nothing, and is reported: the provider asks for
 * a stream only on a call it was told to stream, so a refused one is a call
 * that lost its stream.
 */
export let streamDoor = async (req: Request, env: Env, now = Date.now()) => {
  if ((req.headers.get('upgrade') ?? '').toLowerCase() != 'websocket') {
    return new Response('This is a WebSocket endpoint.', { status: 426 })
  }
  let sealed = new URL(req.url).searchParams.get('call') ?? ''
  let ticket = await opened<Ticket>('call', sealed, secretOf(env))
  let refused = !ticket
    ? 'its ticket was not sealed here'
    : now - ticket.at > ((ticket.minutes ?? MINUTES) + 1) * 60_000
    ? `its ticket is ${Math.round((now - ticket.at) / 1000)} s old`
    : undefined
  if (!ticket || refused) {
    defect(new Error(`A call's stream was refused: ${refused}`), CALL)
    return new Response(null, { status: 404 })
  }
  let { builderOf, carried } = await import('./build-door.ts')
  return builderOf(env, ticket.space)(() => {
    let out = carried('http://builder/operator/call', req)
    out.headers.set(SPACE, ticket.space)
    out.headers.set('x-yak-kernel', '1')
    out.headers.set('x-yak-person', ticket.person)
    out.headers.set('x-yak-call', JSON.stringify(ticket))
    return out
  })
}

/** Text as it is said aloud: no Markdown, and a link named rather than
 * read out. */
export let plain = (text: string) =>
  text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/^\s*(#+|[-*]|\d+\.)\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

// A sentence ends at its stop and the space after it; what is left waits for
// more words.
let SENTENCE = /^(.+?[.!?])(?:["')\]]*)\s+/s

/** A call in progress, as the Operator's host speaks to it. */
export type Call = {
  id?: string
  /** words the Operator wrote while answering this call's caller */
  typed: (text: string) => void
  /** the Operator's model stopped writing for a step, such as a tool call:
   * what it wrote is said now rather than after the step */
  paused: (willCall?: boolean) => void | Promise<void>
  /** the Operator's answer, once its turn ended */
  answered: (text: string) => void
  /** whether the caller is waiting on an answer */
  waiting: () => boolean
  /** the call ended */
  ended: Promise<void>
  /** on a line many share, `name` began speaking */
  spoke?: (name: string) => void
  /** the caller began sharing their `camera` or `screen`, or none: stopped */
  seeing?: (source?: string) => void
  /** nothing proves who hears it ({@link vouched}): answers are texted */
  unproven?: boolean
}

/** How long one of the caller's turns waited, in milliseconds from their
 * last word: for the first sound played back, and for the first of the
 * answer itself (not an acknowledgement). */
export type Timed = { first?: number; answer?: number; asked?: true }

/** What every call needs from the world around it. */
export type Around = {
  /** the call, as the provider names it */
  call: string
  /** the phone provider's side of the call, the socket its audio streams
   * over and how it speaks; none on a call a talking model's own line
   * carries, whose audio never passes here */
  stream?: { wire: Socket; line: Line }
  /** the caller's words, given to the Operator */
  ask: (text: string) => Promise<void>
  /** on a line many share, the account there that began speaking */
  spoke?: (account: string) => void
  /** what is said when the call is answered */
  hello: string
  /** what the call used since it was last charged: seconds of the line and
   * the dollars of what it heard, every CHARGED and as it ends */
  charge: (used: { seconds: number; heard: number }) => Promise<void>
  /** what the call used in all, how its turns were timed, and what ended
   * it (`stop`, `close 1000`, `error`, `quiet`, `left`, `again`, `ended`
   * or `us`),
   * once it ends */
  done: (
    call: { seconds: number; heard: number; turns: Timed[]; ended: string },
  ) => Promise<void>
  /** hang the call up; false where its provider no longer held it */
  hangup: () => Promise<boolean | void>
  minutes?: number
  /** Time for the last microphone frames to be transcribed after End. */
  drain?: number
  /** how often it charges, in milliseconds: CHARGED */
  every?: number
  /** how long a dropped line waits for its stream to open again before the
   * call is reported lost, in milliseconds: RESUMED */
  back?: number
  /** how long a line sends nothing before the call is lost, in
   * milliseconds: QUIET */
  quiet?: number
  /** the caller's browser opened the line: nobody opens it again, and one
   * that never sent a frame was left before the call was answered */
  browser?: boolean
  report?: (error: unknown) => void
  /** the clock its timers and turns run on: the runtime's */
  time?: Clock
}

// What a call hears with: it closes its stream, never waiting on the turns
// it was still hearing.
type Heard = Omit<Turns, 'end'>

/** A call heard and spoken around the Operator's own model. */
export type Talk = Around & {
  /** audio heard a turn at a time */
  listen: (told: Told) => Heard
  /** text spoken as raw samples in the line's format */
  say: (
    text: string,
    signal?: AbortSignal,
  ) => Promise<ReadableStream<Uint8Array>>
  /** Each line spoken to the caller, or heard from them. */
  note?: (
    text: string,
    said: boolean,
    key?: string,
    parts?: Fragment[],
  ) => Promise<void>
  hearing?: Told['hearing']
  /** what is said, one after another, when a caller's turn has had no
   * answer for `wait` milliseconds */
  ack?: string[]
  /** how long a caller waits in silence before an acknowledgement: WAIT */
  wait?: number
}

/** The Operator's own tools, as another model working for the caller calls
 * them (@yaks/operator/operator-offering `tools`). */
export type Tools = Awaited<ReturnType<Operator['tools']>>

/** A call a model hears and speaks itself, asking the Operator. */
export type Talking = Around & {
  /** its stream, opened on `opens`: the call's `hello`, the model's first
   * words, said before it hears the caller (@yaks/speech `talk`) */
  talk: (told: Talked, opens: string) => Talker
  /** Raw speech for feedback on a line we carry. */
  say?: Talk['say']
  /** its status tools beside `ask`, each answered by reading */
  looks?: Look[]
  /** the Operator's own tools, for a larger model the talking model hands
   * hard requests to on its provider's side (`BACKEND`) */
  tools?: Tools
  /** each line said on the call, the caller's or (`said`) the model's, for
   * their conversation, settled once it is kept there */
  note: NonNullable<Talk['note']>
  hearing?: Talked['hearing']
  /** the model's words so far in the line it is saying, `key` the line's,
   * which its kept line (`note`) is given too */
  saying?: (text: string, key: string, start?: number) => void
  /** that someone asked for notes of the call (`TAKE_NOTES`), kept so they
   * are written once it ends */
  notes?: () => Promise<void>
  /** Pass the words heard in the browser through to its chat tools. */
  verbatim?: boolean
  activity?: (state: VoiceState) => void
  failed?: () => void
}

// The least audio sent to the line at once: a tenth of a second in its
// format.
let chunkOf = (format: Line['format']) =>
  format.rate / 10 * (format.encoding == 'linear16' ? 2 : 1)

let GOODBYE = 'I have to go now. Call me back any time.'

/** What the Operator says to fill a wait the caller would notice, a
 * different line each time. */
export let ACKS = [
  'One moment.',
  'Let me see.',
  'Just a moment, please.',
  'Bear with me.',
]

// How long a caller hears nothing after their turn before an
// acknowledgement fills it: a quick answer comes with none.
let WAIT = 2000

let CALL = { request: 'operator call' }

// A provider's talking model is given its voice as its session opens
// (@yaks/speech openai.ts), and OpenAI's Realtime keeps it once it has
// spoken, so a voice set during the call is heard on the next one.
let FIXED =
  'Your provider fixes your voice for this call. When they ask for another voice, the Operator can still save it, and it is heard from their next call on; tell them so, and never say this call has changed voice.'

// What a talking model is told on a call nothing proves the caller of.
let UNPROVEN =
  'The phone company did not confirm that this caller holds the number they show, so you were told nothing about the person it belongs to and have no status tools. Never say or guess their name, or whether you know anything about them. Take every question about them, their apps, people, messages or work, and anything they want done, to the Operator as usual: its answer goes by text to that number, never to you, and you say only that. If they ask why, say you could not confirm the number they are calling from.'

/** What an unproven caller hears in place of the Operator's answer: where it
 * went, or that it did not go. */
export let APART = {
  texted: 'I have texted the answer to your number.',
  kept: 'The answer is in your chat on yaks dot app.',
  unsent:
    'I could not text you the answer. It is in your chat on yaks dot app.',
}

// The codes a socket closes with on purpose: done, going away, or none given.
let CLEAN = [1000, 1001, 1005]

// What a caller hears when their request fails on our side, a different
// line each time it fails again, never the error's own words.
let SORRY = [
  "Hmm, I'm sorry, something went wrong on our end and I couldn't do that. It's been reported.",
  "I'm sorry, I'm still running into errors with that. Someone is looking into it.",
  'Apologies, that failed again on our side. You could try me again a little later, or send it as a text.',
]
let sorry = (n: number) => SORRY[Math.min(n, SORRY.length - 1)]

// What a talking model is given when the Operator could not be asked, for
// it to tell the caller in its own words.
let FAILED =
  'That failed because of an error on our side, which has been reported. Tell them so in a sentence of plain words, without anything technical, and do not ask them to repeat it.'

// Nothing on a call is refused to the caller: a refusal there is a write of
// ours the platform would not take, and is reported like any failure.
let reporter = (o: Around) => o.report ?? ((e: unknown) => defect(e, CALL))

// A socket's events come from the runtime after the call's request was
// answered: each listener runs, and reports, in the call's invocation.
let held = (socket: Socket) => tied(socket, CALL)

// What every call shares: the caller's audio taken off the wire (`hear`),
// audio played to them, each turn timed from their last word, the time
// limit, what it used charged as it goes (`heard` answers what hearing has
// cost so far), and the call ended once (`close`). The provider says a call
// stopped when it ends, but not that it says so before it closes the line,
// so a line closed cleanly ends the call quietly. One that fails, or closes
// any other way before the call ended, is a stream the call lost, unless the
// provider opens it again: it does when the object carrying it restarts, as
// every deploy restarts it, and the call says it is back, ending the line it
// replaced if this object still carries it. A line that goes quiet is lost
// the same way: the stream its provider opened again may have been given
// up before it was answered, whose socket never closes. A browser that gives
// up its socket before it is answered (End pressed, the page left) leaves
// one the same way, but it never sent a frame and opens no other: the
// caller left, and the call ends without a loss. So does a line that went
// quiet after it said it was put aside (`away`): a browser whose page was
// hidden, which may stop its microphone (as a phone's browser does), the
// caller having left the page. A restarted
// object's wait dies with it; a stream it cannot open again is refused at
// the door, which reports it.
let carry = (
  o: Around,
  hear: (audio: Uint8Array) => void,
  heard: () => number,
  close: () => void,
) => {
  let report = reporter(o)
  let wire = o.stream && held(o.stream.wire)
  let line = o.stream?.line
  let time = o.time ?? system
  away.get(o.call)?.cancel()
  away.delete(o.call)
  if (wire) carried.get(o.call)?.()
  let lost = (error: Error) =>
    away.set(o.call, {
      at: time.now(),
      cancel: time.after(o.back ?? RESUMED, () => {
        away.delete(o.call)
        report(error)
      }),
    })
  let started = time.now(), over = false
  let timers: (() => void)[] = []
  let later = (ms: number, f: () => void) => timers.push(time.after(ms, f))
  let turns: Timed[] = []
  let turn: { at: number; timed: Timed } | undefined
  let finished: () => void
  let ended = new Promise<void>((resolve) => finished = resolve)
  let used = { seconds: 0, heard: 0 }
  let charge = () => {
    let last = used
    used = { seconds: (time.now() - started) / 1000, heard: heard() }
    return o.charge({
      seconds: used.seconds - last.seconds,
      heard: used.heard - last.heard,
    }).catch(report)
  }
  let charging = () =>
    later(o.every ?? CHARGED, () => {
      charge()
      charging()
    })
  charging()
  // A call whose line the talking model carries is hung up once this side
  // lets it go, unless it ended: the caller would be left talking to a
  // model with no Operator behind it. Its stream may close uncleanly as the
  // caller hangs up, so `dropped` is reported only where the call was still
  // held, or hanging it up could not say.
  let finish = (ended = 'us', dropped?: Error) => {
    if (over) return
    over = true
    if (carried.get(o.call) == again) carried.delete(o.call)
    for (let cancel of timers) cancel()
    close()
    try {
      wire?.close(1000)
    } catch {
      // Already closed by the other side.
    }
    if (!wire && ended != 'ended') {
      o.hangup().then((held) => {
        if (dropped && held !== false) report(dropped)
      }, (error) => {
        if (dropped) report(dropped)
        report(error)
      })
    }
    Promise.all([charge(), o.done({ ...used, turns, ended }).catch(report)])
      .finally(finished)
  }
  let again = () => finish('again')
  let heardAt = time.now(), sent = false, aside = false
  let listening = (ms: number) =>
    later(ms, () => {
      let left = heardAt + (o.quiet ?? QUIET) - time.now()
      if (left > 0) return listening(left)
      if (o.browser && !sent) return finish('left')
      if (aside) return finish('away')
      lost(new Error(`A call's line went quiet before it ended`))
      finish('quiet')
    })
  if (wire) {
    carried.set(o.call, again)
    listening(o.quiet ?? QUIET)
  }
  let draining = false
  wire?.addEventListener('message', (event) => {
    heardAt = time.now()
    sent = true
    if (draining || over) return
    let frame: Frame = line!.frame(String(event.data))
    if (frame.away !== undefined) aside = frame.away
    if (frame.audio) hear(frame.audio)
    if (frame.speaker) o.spoke?.(frame.speaker)
    if (frame.stop && o.drain) {
      draining = true
      hear(new Uint8Array(line!.format.rate * 2))
      return later(o.drain, () => finish('stop'))
    }
    if (frame.stop) finish('stop')
  })
  wire?.addEventListener('close', ({ code }) => {
    if (!over && !CLEAN.includes(code ?? 1005)) {
      lost(new Error(`A call's line closed with ${code} before it ended`))
    }
    finish(`close ${code ?? 1005}`)
  })
  wire?.addEventListener('error', () => {
    if (!over) lost(new Error(`A call's line failed before it ended`))
    finish('error')
  })
  // The first sound of a turn's answer, timed from the caller's last word;
  // `answer` false for an acknowledgement.
  let timed = (answer: boolean) => {
    if (!turn) return
    let ms = time.now() - turn.at
    turn.timed.first ??= ms
    if (answer) turn.timed.answer ??= ms
  }
  // When the audio given to the line so far has played: it plays as fast as
  // it is spoken, from when it reaches the line or the end of what came
  // before, whichever is later.
  let rate = line && perSecond(line.format)
  let ends = 0
  return {
    report,
    ended,
    finish,
    later,
    over: () => over,
    /** the caller's turn ended `ago` seconds before now */
    stopped: (ago = 0) => {
      turn = { at: time.now() - ago * 1000, timed: {} }
      turns.push(turn.timed)
    },
    /** what played since the turn ended was an acknowledgement, and the
     * turn asked the Operator */
    acked: () => {
      if (!turn) return
      delete turn.timed.answer
      turn.timed.asked = true
    },
    /** audio played to the caller, the answer's unless `answer` is false */
    play: (audio: Uint8Array, answer = true, audible = true) => {
      if (!audio.length || over || !wire) return
      wire.send(line!.play(audio))
      if (rate) {
        ends = Math.max(ends, time.now()) +
          Math.round(audio.length / rate * 1000)
      }
      if (audible) timed(answer)
    },
    /** when what was given to the line has played: now, where nothing
     * plays or the line is the talking model's own */
    ends: () => Math.max(ends, time.now()),
    /** audio began playing on a line the talking model carries */
    plays: (answer: boolean) => !over && timed(answer),
    /** stop what is playing */
    clear: () => {
      ends = 0
      wire?.send(line!.clear())
    },
    /** at the time limit, `goodbye` said and the call hung up */
    limit: (goodbye: () => void) =>
      later((o.minutes ?? MINUTES) * 60_000, () => {
        goodbye()
        later(6000, () => o.hangup().catch(report))
      }),
  }
}

/**
 * One call's conversation, heard and spoken around the Operator's own model:
 * the caller's turns given to the Operator, and what it writes spoken back a
 * sentence at a time, what it wrote before a tool said before the tool runs.
 * A turn with nothing said for `wait` is acknowledged, said then, so in the
 * voice the Operator has then; a caller who starts talking stops whatever is
 * playing.
 */
export let converse = (o: Talk): Call => {
  let asked = false, streamed = false, buffer = '', failed = 0
  // The caller's turns, and whether anything was said since the last ended.
  let turn = 0, spoke = false, acks = 0
  // Each barge-in starts a new generation; speech of an older one is dropped.
  let generation = 0
  let chain = Promise.resolve()
  let stream: Heard | undefined
  // The call's greeting plays before the caller is heard: what they say
  // over it, a hello or the sound of picking up, starts no turn, which
  // would stop the greeting and have the Operator answer with its own.
  let opens = o.stream && plain(o.hello)
    ? first(o.stream.line.format)
    : undefined
  let chunk = o.stream ? chunkOf(o.stream.line.format) : 800
  let c = carry(
    o,
    (audio) => stream?.send(opens ? opens.heard(audio) : audio),
    () => stream?.spent().dollars ?? 0,
    () => {
      feedback.clear()
      stream?.close()
    },
  )
  let queue = (play: (mine: number) => Promise<void>) => {
    let mine = generation
    chain = chain.then(() =>
      mine == generation && !c.over() ? play(mine) : undefined
    ).catch(c.report)
  }
  // `lead` is told the audio as it is given to the line, and that it all was.
  let speak = (
    text: string,
    answer = true,
    lead?: typeof opens,
    signal?: AbortSignal,
  ) => {
    let words = plain(text)
    if (!words || c.over()) return
    spoke = true
    queue(async (mine) => {
      let held = new Uint8Array(0)
      let started = false
      let send = () => {
        if (!held.length) return
        lead?.said(held)
        let audible = !o.stream || sounds(held, o.stream.line.format)
        c.play(held, answer, audible)
        if (audible) feedback.played(signal != undefined)
        if (audible && !started) {
          started = true
          let text = spokenProse(words)
          if (text) o.note?.(text, true).catch(c.report)
        }
        held = new Uint8Array(0)
      }
      try {
        let reader = (await o.say(words, signal)).getReader()
        while (true) {
          let next = await reader.read()
          if (mine != generation || c.over() || signal?.aborted) {
            await reader.cancel()
            return
          }
          if (next.done) break
          let more = new Uint8Array(held.length + next.value.length)
          more.set(held)
          more.set(next.value, held.length)
          held = more
          if (held.length >= chunk) send()
        }
        send()
      } catch (error) {
        if (!signal?.aborted) throw error
      } finally {
        lead?.done()
      }
    })
  }
  let feedback = voiceFeedback(
    (words, signal) => speak(words, false, undefined, signal),
    c.report,
    o.time,
  )
  let ack = o.ack ?? []
  stream = o.listen({
    start: () => {
      generation++
      feedback.clear()
      c.clear()
    },
    hearing: o.hearing,
    end: ({ text, key }) => {
      if (!text || c.over()) return
      c.stopped()
      feedback.begin()
      asked = true
      streamed = false
      buffer = ''
      spoke = false
      let mine = ++turn
      if (ack.length) {
        c.later(o.wait ?? WAIT, () => {
          if (mine != turn || spoke || !asked) return
          speak(ack[acks++ % ack.length], false)
        })
      }
      let heard = o.note?.(text, false, key)
      let requested = heard
        ? heard.catch(c.report).then(() => o.ask(text))
        : o.ask(text)
      requested.catch((error) => {
        c.report(error)
        asked = false
        feedback.clear()
        speak(sorry(failed++))
      })
    },
    lost: (why) => {
      c.report(new Error(`A call's speech stream was lost: ${why}`))
      c.finish()
    },
  })
  c.limit(() => speak(GOODBYE))
  speak(o.hello, false, opens)
  return {
    typed: (text) => {
      if (!asked) return
      streamed = true
      buffer += text
      let m
      while ((m = SENTENCE.exec(buffer))) {
        speak(m[1])
        buffer = buffer.slice(m[0].length)
      }
    },
    paused: (willCall) => {
      if (!asked) return
      if (buffer.trim()) speak(buffer, !willCall)
      buffer = ''
      if (willCall) {
        c.acked()
        return spoke ? chain.then(feedback.before) : feedback.before()
      }
    },
    answered: (text) => {
      feedback.done()
      if (streamed) speak(buffer)
      else speak(text)
      buffer = ''
      asked = streamed = false
    },
    waiting: () => asked,
    ended: c.ended,
  }
}

/** The one tool a talking model has: the Operator, given what the caller
 * wants. */
export let ASK = {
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
export let TAKE_NOTES = {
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
  }. Speak like a refined British butler: cool, calm, professional, and brisk: a sentence or two, each short, in plain speech. The call opening handles the greeting. In every reply, address the caller as “you” and leave their name out, even when it appears in your notes or the Operator's words.`

// What a turned model is told of what to answer and how it asks.
let TURNED =
  `Most of what a caller says is not a request, and you answer it yourself, never with the ask tool: greetings, thanks, goodbyes and small talk; fillers such as oh or hm; acknowledgements such as okay, yep, right, cool or got it; a laugh; and a reaction or remark such as "that's odd" or "we still have work to do". To these say a word or two, and never ask what they meant. Half a sentence they have not finished, or an um or uh with more to come, you let go on: listen, and say nothing. Words that make no sense where they fall, such as "one" or "under the sink", are the room or the line: let them pass. While you wait for an answer, an okay or a hum needs nothing from you. You are told the newest of your conversation with them as the call starts; your status tools (work, updates, apps, conversation) look up how things stand. A question about how things stand, such as what you are working on and how far it got, whether anything needs them, which apps they have, or what was said before, you answer yourself from what you were told or a status tool, at once, as nothing more than what they say. Anything else they ask with content goes to the ask tool, at once, with their request in their own words: anything they want done, found, remembered or changed, and any question your notes and status tools do not answer. Never do anything yourself: whatever is done is done through ask. Through it you can do anything they could ask of you in writing, so never say you cannot do something or have no tools: ask. Never speak of the tool or of anyone else doing the work. Then say what it answers, in your own voice, as briefly as it allows. Never guess what the tool would know.`

// What a duplex model is told of when to speak and what to hand over.
let DUPLEX =
  `Backchannel policy: Seldom; a quiet "mm" at most while they explain something long.

Interruption policy: When they talk over you with words that say something, stop at once, even mid-sentence, and listen. An okay, a hum, a laugh, or a word that makes no sense where it falls, such as "one" or "under the sink", is the room or the line: go on. Half a sentence they have not finished, or an um or uh with more to come, you let go on: listen, and say nothing.

Delegation policy: Your backend is the Operator's own work, which can do anything they could ask of you in writing. Delegate at once whenever they want something done, found, remembered or changed, and for any question your notes do not answer, after a brief spoken acknowledgement. Do not delegate greetings, thanks, goodbyes and small talk; fillers such as oh or hm; acknowledgements such as okay, yep, right, cool or got it; a laugh; or a reaction or remark such as "that's odd" or "we still have work to do": to these say a word or two, and never ask what they meant. Do not delegate a question about how things stand that your notes answer, such as what you are working on and how far it got, whether anything needs them, which apps they have, or what was said before: answer it yourself, at once. You are told the newest of your conversation with them as the call starts, and your status tools say how things stand. Never do anything yourself, and never say you cannot do something: delegate. Never speak of the backend or of anyone else doing the work. Say what it answers in your own voice, as briefly as it allows. Never guess what it would know.`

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
) =>
  [
    duplex
      ? `${butler(name, room, browser)}\n\n${DUPLEX}`
      : `${butler(name, room, browser)} ${TURNED}`,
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
export let spokenIn = (tag?: string) => {
  let lang = tag?.split('-')[0]
  if (!lang || lang == 'en') return ''
  let name = new Intl.DisplayNames(['en'], { type: 'language' }).of(tag!) ??
    tag
  return `The caller's browser is set to ${name}: speak ${name} to them, and expect to hear it. If they speak another language, answer in theirs.`
}

/** What a larger model a talking model hands hard requests to on its
 * provider's side is told: that it works for the caller's Operator on a live
 * call, with the Operator's tools, and hands longer work to the Operator. */
export let backed = (name: string, now: Date, zone?: string) =>
  `You work for ${name}, a person's Operator on yaks.app, while it is on the phone with them: it hands you what they ask that needs thought, facts, their apps or something done. Transcripts of the call can have mistakes and unfinished phrases; use the latest of what they said, and when a detail you need is unclear, say what to ask them instead of guessing. You have the Operator's tools: use them for their apps, rows, messages, reminders and memory. Anything that takes more than a few steps, such as building or changing an app, or that needs the Operator's own conversation with them, give to the ask tool in their words, and report what it answers. Answer in a sentence or two of plain words with the facts and what was done, and say something was done only once a tool said so. Address the caller as “you” and leave their name out of the reply. ${timePolicy} ${
    clockItem(zone, now.getTime())
  } The clock was read at the start of the call. For the current time, use the ask tool for a fresh reading.`

/**
 * One call's conversation with a model that hears and speaks itself: the
 * caller's audio goes to it and its audio to them, and what it asks of the
 * Operator (`ASK`) goes to their one conversation, the Operator's answer
 * given back for it to say. An answer that comes with nothing asked, such as
 * a helper's outcome, it says as it comes. Its stream opens on the call's
 * `hello`, the one greeting a call has: the model says it and hears the
 * caller only once it has, so a hello of theirs said over it, or the sound
 * of the line picking up, is not answered with a second.
 */
export let talking = (o: Talking): Call => {
  let pending: ((text: string) => void)[] = []
  let talker: Talker | undefined
  // On a line many share, who spoke last, whose words what is heard is kept
  // as.
  let who: string | undefined
  // What the response under way heard and said, kept in the conversation in
  // the order it was said: once the response ends, or before what it asks
  // the Operator (`all`), so the caller's words come before the request made
  // of them. What it says of an answer is what the caller heard of it. A
  // line it said is kept once its audio has played (`due`), and the lines
  // after it wait for it, so the chat shows its words as they are heard.
  let time = o.time ?? system
  let lines: {
    text: string
    said: boolean
    key?: string
    due?: number
    parts?: Fragment[]
  }[] = []
  let kept = Promise.resolve()
  let waiting: (() => void) | undefined
  // The keys of its lines kept, whose captions are over.
  let settled = new Set<string>()
  let keep = (all = true) => {
    waiting?.()
    waiting = undefined
    let now = time.now()
    let at = all || c.over() ? -1 : lines.findIndex((l) => (l.due ?? 0) > now)
    for (let l of lines.splice(0, at < 0 ? lines.length : at)) {
      if (l.key) settled.add(l.key)
      kept = o.note(l.text, l.said, l.key, l.parts)
    }
    if (lines.length) {
      waiting = time.after(lines[0].due! - now, () => void keep(false))
    }
    return kept
  }
  // The words it is saying, captioned in the chat as the audio carrying
  // them plays: each part once what reached the line before it has played.
  let says = 0, saying: string | undefined
  let captions: (() => void)[] = []
  let caption = (text: string, start?: number) => {
    if (!o.saying) return
    let key = saying ??= `said ${++says}`
    let show = () => {
      if (!settled.has(key)) o.saying!(text, key, start)
    }
    let wait = c.ends() - time.now()
    if (wait > 0) captions.push(time.after(wait, show))
    else show()
  }
  let c = carry(
    o,
    (audio) => talker?.send(audio),
    () => talker?.spent().dollars ?? 0,
    () => {
      feedback.clear()
      keep()
      talker?.close()
    },
  )
  let generation = 0
  let speak = async (text: string, signal: AbortSignal) => {
    if (c.over()) return
    let stream = o.stream
    if (!stream || !o.say) return talker?.say(text)
    let mine = generation
    let reader = (await o.say(text, signal)).getReader()
    let noted = false
    while (true) {
      let next = await reader.read()
      if (next.done) {
        if (!noted && !signal.aborted) {
          throw new Error('Speech synthesis returned no audible feedback')
        }
        return
      }
      if (c.over() || mine != generation || signal.aborted) {
        return reader.cancel()
      }
      let audible = sounds(next.value, stream.line.format)
      c.play(next.value, false, audible)
      if (audible && !noted) {
        noted = true
        feedback.played(true)
        line(text, true)
      }
    }
  }
  let feedback = voiceFeedback(speak, c.report, time, c.ends)
  let asking = false, latest = ''
  let activity = (state: VoiceState) => {
    if (!c.over()) o.activity?.(state)
  }
  let working = async <T>(read: () => Promise<T>, speaking = true) => {
    activity('working')
    let work = speaking ? feedback.work() : undefined
    try {
      if (work) await work.ready
      return await read()
    } finally {
      if (work) await work.done()
      if (!asking) activity('listening')
    }
  }
  let line = (
    text: string,
    said: boolean,
    key?: string,
    parts?: Fragment[],
  ) => {
    lines.push({
      text,
      said,
      key,
      ...said ? { due: c.ends() } : {},
      ...parts?.length ? { parts } : {},
    })
    if (said || o.activity || o.hearing) void keep(false)
  }
  let looks = new Map((o.looks ?? []).map((l) => [l.name, l]))
  // What the caller asked, in their words, put to the Operator: its answer
  // comes through `answered`.
  let ask = async (input: string) => {
    c.acked()
    asking = true
    let answer!: (text: string) => void
    let answered = new Promise<string>((resolve) => answer = resolve)
    pending.push(answer)
    try {
      await keep()
      await o.ask(input)
    } catch (error) {
      let at = pending.indexOf(answer)
      if (at >= 0) pending.splice(at, 1)
      asking = pending.length > 0
      c.report(error)
      return FAILED
    }
    return await answered
  }
  talker = o.talk({
    over: () => {
      generation++
      feedback.clear()
      c.clear()
      for (let cancel of captions.splice(0)) cancel()
    },
    stopped: (ago) => {
      generation++
      c.stopped(ago)
      feedback.begin()
      activity('working')
    },
    hearing: o.hearing &&
      ((text, key, start) =>
        o.hearing!(text && who ? `${who}: ${text}` : text, key, start)),
    heard: (text, key, parts) => {
      latest = text
      line(who ? `${who}: ${text}` : text, false, key, parts)
    },
    saying: caption,
    said: (text, parts) => {
      line(text, true, saying, parts)
      saying = undefined
      captions = []
    },
    done: () => {
      void keep(false)
      if (!asking) activity('listening')
    },
    audio: (bytes) => {
      let audible = !!o.stream && sounds(bytes, o.stream.line.format)
      c.play(bytes, !asking, audible)
      if (audible) feedback.played()
    },
    plays: () => {
      c.plays(!asking)
      feedback.played()
    },
    ended: () => c.finish('ended'),
    call: (name, args, speaking) =>
      working(async () => {
        if (name == TAKE_NOTES.name) {
          if (!o.notes) return `There is no tool called ${name}.`
          return await o.notes().then(
            () =>
              'Noted. Keep listening: the notes are written from what is said once the call ends.',
            (error) => {
              c.report(error)
              return FAILED
            },
          )
        }
        let look = looks.get(name)
        if (look) {
          return await look.read().catch((error) => {
            c.report(error)
            return FAILED
          })
        }
        if (name != ASK.name) {
          if (!o.tools) return `There is no tool called ${name}.`
          return await keep().then(() => o.tools!.run(name, JSON.parse(args)))
            .catch((error) => {
              // A tool's refusal of what it was asked is its answer.
              if (error instanceof CallError) return error.message
              c.report(error)
              return FAILED
            })
        }
        let { request } = JSON.parse(args) as { request?: string }
        let input = o.verbatim && latest ? latest : String(request ?? '')
        return { text: await ask(input), from: 'the Operator' }
      }, speaking !== false && name != TAKE_NOTES.name),
    delegate: (request, speaking) =>
      working(async () => ({
        text: await ask(request),
        from: 'the Operator',
      }), speaking),
    lost: (why, code) => {
      let error = new Error(`A call's talk stream was lost: ${why}`)
      if (!o.stream && code != undefined) {
        return c.finish(`close ${code}`, error)
      }
      c.report(error)
      try {
        if (!c.over()) o.failed?.()
      } finally {
        c.finish()
      }
    },
    refused: (why) =>
      c.report(
        new Error(`A call's talk model refused what it was sent: ${why}`),
      ),
  }, o.hello)
  c.limit(() => talker?.say(GOODBYE))
  return {
    typed: () => {},
    paused: () => {},
    answered: (text) => {
      let next = pending.shift()
      asking = pending.length > 0
      if (next) return next(plain(text))
      // Said as it comes.
      talker?.say(plain(text), 'the Operator')
    },
    waiting: () => pending.length > 0,
    ended: c.ended,
    spoke: (name) => {
      who = name
      if (!c.over()) talker?.tell(`${name} is speaking.`)
    },
    seeing: (source) => {
      if (!c.over()) talker?.see?.(source)
    },
  }
}

// A tool a talking model is given.
type Tool = Setup['tools'][number]

// The calls this object carries, by space and person: one each.
let live = new Map<string, Call>()
let keyOf = (space: string, person: string) => `${space} ${person}`

/** The call a person is on with this space's Operator, if any. */
export let callOf = (space: string, person: string) =>
  live.get(keyOf(space, person))

// The call waiting on an Operator session, when the session is its person's
// conversation (not a helper's) and they are on a call waiting for it.
let waitingOn = async (
  store: Parameters<typeof ownerOf>[0],
  session: string,
) => {
  if (!live.size) return
  let [row] = await store.g.get([session])
  if (!row || row.spawned) return
  let owner = await ownerOf(store, session)
  let call = owner && callOf(owner.space, owner.person)
  return call?.waiting() ? call : undefined
}

/** Words an Operator session wrote: spoken on the call waiting on it. */
export let typed = async (
  store: Parameters<typeof ownerOf>[0],
  session: string,
  text: string,
) => (await waitingOn(store, session))?.typed(text)

/** An Operator session's model ended a step, such as before a tool call:
 * what it wrote is said on the call waiting on it now. */
export let stepped = async (
  store: Parameters<typeof ownerOf>[0],
  session: string,
  willCall: boolean,
) => (await waitingOn(store, session))?.paused(willCall)

/** A client socket as Workers open one, its events run in the call's
 * invocation (speech.ts `upgrading`). */
export let upgraded = upgrading(CALL)

// The WebSocket pair the runtime makes, declared structurally as build.ts does.
declare let WebSocketPair: { new (): { 0: unknown; 1: Upgraded } }

/** Who began speaking in a voice room: the person their account is linked
 * to or the guest it speaks as (chat.ts `guestOf`), and their name. */
type Speaking = {
  person: string
  linked: boolean
  name: string
}

/**
 * Who has spoken in a voice room. What its talking model asks is its own
 * summary of what it heard, so an ask may carry anyone's words who spoke
 * since its asker's last ask, or since the call began where it has not asked
 * (`asks`); a line heard now, anyone's who spoke since the newest ask, or
 * before any, anyone's where more than one spoke (`heard`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { voices } from './operator-calls.ts'
 * let v = voices()
 * v.spoke('ann')
 * equal([v.heard(), v.asks('ann'), v.heard()], [false, false, false])
 * v.spoke('bo')
 * equal(v.heard(), true)
 * v.spoke('ann')
 * equal([v.asks('ann'), v.asks('ann'), v.heard(), v.asks('bo')], [true, false, false, true])
 * ```
 */
export let voices = () => {
  let all = new Set<string>()
  // Whether another spoke since each asker's last ask.
  let since = new Map<string, boolean>()
  let asker: string | undefined
  let others = (account: string) =>
    since.get(account) ?? [...all].some((a) => a != account)
  return {
    spoke: (account: string) => {
      all.add(account)
      for (let a of since.keys()) if (a != account) since.set(a, true)
    },
    asks: (account: string) => {
      let heard = others(account)
      since.set(account, false)
      asker = account
      return heard
    },
    heard: () => asker ? others(asker) : all.size > 1,
  }
}

let speakingIn = async (
  env: Env,
  room: NonNullable<Ticket['room']>,
  account: string,
): Promise<Speaking> => {
  let { basicsOf, guestOf, linked, PLATFORMS } = await import('./chat.ts')
  let platform = PLATFORMS.get(room.via)!
  let [mine, basics] = await Promise.all([
    linked(env, platform, account),
    basicsOf(env, room.via, room, [account]).catch((e) => {
      defect(e, CALL)
      return undefined
    }),
  ])
  let known = mine ? await directoryOf(env.STORE).known(mine) : undefined
  return {
    person: mine ?? await guestOf(env, room.via, account),
    linked: !!mine,
    name: known?.name ||
      basics?.people.find((p) => p.id == account)?.name ||
      'someone',
  }
}

/**
 * What a call to `space`'s Operator shares however its audio travels: what
 * the caller says asked of the Operator, what it used charged at the line's
 * `perMinute`, how its turns were timed logged as it ends, and a talking
 * model's call (`talks`), its lines kept in their conversation and its tools
 * the Operator's status and `ask`. `begin` makes the call this object's.
 */
export let calling = async (
  env: Env,
  operator: Operator,
  space: Space,
  ticket: Ticket,
  armed: () => Promise<void> | undefined,
  o: {
    setup: ReturnType<typeof setupOf>
    perMinute: number
    charge?: Around['charge']
    drain?: number
    activity?: Talking['activity']
    failed?: Talking['failed']
    hangup: Around['hangup']
    /** how its audio travels, for the log */
    line: string
  },
) => {
  let { setup } = o
  let proven = vouched(ticket)
  let opens = opening(
    proven ? ticket : { ...ticket, first: undefined },
    space.operator ?? 'your Operator',
    Date.now(),
    away.get(ticket.call)?.at,
  )
  let turn = 0
  let key = keyOf(space.eid, ticket.person)
  let call: Call | undefined
  // In a voice room, who spoke last: the words asked of the Operator are
  // theirs, as a room's are their writer's, and the call is told their name.
  let speaker:
    | { account: string; known: Promise<Speaking | undefined> }
    | undefined
  // Who has spoken: an ask, or a line kept, that may carry someone else's
  // words is `heard` and steers its turn (operator-approvals.ts `steering`).
  let others = ticket.room ? voices() : undefined
  let spoke = ticket.room
    ? (account: string) => {
      others!.spoke(account)
      if (speaker?.account == account) return
      let known = speakingIn(env, ticket.room!, account).catch((error) => {
        if (speaker?.known == known) speaker = undefined
        defect(error, CALL)
        return undefined
      })
      speaker = { account, known }
      void known.then((s) => {
        if (s && speaker?.known == known) call?.spoke?.(s.name)
      }).catch((error) => defect(error, CALL))
    }
    : undefined
  // The space's own names, for a proven caller: read while the rest of the
  // call is made ready, and a call goes on without names it cannot read.
  let naming = proven
    ? namesOf(directoryOf(env.STORE), space, ticket.person).catch((e) => {
      defect(e, { ...CALL, request: 'call vocabulary' })
      return []
    })
    : []
  // What the call hears and writes: the platform's words and those names.
  let words: string[] = []
  // A line heard or said, as it is shown, kept and asked: `yaks.app`, however
  // it sounded.
  let spelled = (text: string) => written(text, words)
  // The caller's words, or a talking model's request made of them (`call`),
  // to their conversation, answered by `model`.
  let asking = (model: string, call?: string) => async (said: string) => {
    let text = spelled(said)
    let id = requestId(space.eid, opens.turn(++turn))
    let asker = speaker
    let app = ticket.browser?.app
    let { page: beside, ...context } = ticket.browser?.page ?? {}
    let heard = !!asker && others!.asks(asker.account)
    let writer = await asker?.known
    await receive(
      operator.store,
      {
        space: space.eid,
        person: ticket.person,
        channel: 'voice',
        address: writer?.name ?? ticket.from,
        reply_to: ticket.to,
        via: ticket.via,
        ...app ? { app } : {},
        ...beside ? { page: beside, context } : {},
        ...ticket.attested ? { attested: true } : {},
        ...writer
          ? {
            writer: writer.person,
            ...writer.linked ? { linked: true } : {},
          }
          : {},
        model,
        ...call ? { call } : {},
      },
      text,
      { id, ...heard ? { heard } : {} },
    )
    await armed()
  }
  let around = {
    call: ticket.call,
    ...spoke ? { spoke } : {},
    hello: opens.hello,
    minutes: opens.minutes,
    drain: o.drain,
    ...ticket.browser ? { browser: true } : {},
    charge: o.charge ??
      (({ seconds, heard }: Parameters<Around['charge']>[0]) =>
        countedSpend(
          env,
          space,
          heard + seconds / 60 * o.perMinute,
          0,
          new Date(),
          'voice',
        )),
    done: async (
      { seconds, heard, turns, ended }: Parameters<Around['done']>[0],
    ) => {
      if (live.get(key) == call) live.delete(key)
      // How long each turn waited, for comparing providers, models and
      // lines.
      console.log(JSON.stringify({
        call: 'operator',
        line: o.line,
        provider: setup.provider.name,
        model: setup.model,
        voice: setup.voice,
        speed: setup.speed,
        seconds: Math.round(seconds),
        dollars: heard + seconds / 60 * o.perMinute,
        ended,
        turns,
      }))
      // The final words are saved before the unfinished captions are cleared.
      for (let key of captions.keys()) hearing('', key)
      await noted
      // Notes asked of it are written from every line it kept.
      let asked = await notesOf(operator.store, space, ticket, ticket.call)
        .catch((e) => defect(e, CALL))
      if (asked) await armed()
    },
    hangup: o.hangup,
  }
  // A talking model's call, line by line, kept in order: where it began,
  // then what was said on it.
  let noted = Promise.resolve()
  let captions = new Map<string | undefined, VoiceLine>()
  let notify = operator.hearing?.({ person: ticket.person }, space)
  // A line being said, the caller's or (`said`) its voice's, captioned in
  // their conversation until it is kept.
  let hearing = (
    text: string,
    key?: string,
    start?: number,
    said = false,
  ) => {
    if (!notify) return
    let line = captions.get(key)
    if (!text.trim()) {
      if (!line) return
      captions.delete(key)
    } else if (!line) {
      line = {
        line: mint(),
        call: ticket.call,
        via: ticket.via,
        app: ticket.browser?.app,
        ...said ? { said } : {},
        ...start == null ? {} : { start },
      }
      captions.set(key, line)
    }
    let current = line
    noted = noted.then(() => notify(current, spelled(text))).catch((e) =>
      defect(e, CALL)
    )
  }
  let keeping = (
    text: string,
    o: {
      said?: boolean
      began?: boolean
      notes?: boolean
      heard?: boolean
      caption?: string
      parts?: Fragment[]
    },
  ) => {
    let app = ticket.browser?.app
    let kept = noted.then(() =>
      operator.note({ person: ticket.person }, space, spelled(text), {
        call: ticket.call,
        ...o,
        ...o.began || o.said || ticket.browser ? { via: ticket.via } : {},
        ...app ? { app } : {},
      })
    )
    noted = kept.catch((e) => defect(e, CALL))
    return kept
  }
  let note = (text: string, o: Parameters<typeof keeping>[1]) => {
    keeping(text, o)
    return noted
  }
  let transcribed = (
    text: string,
    said: boolean,
    key?: string,
    parts?: Fragment[],
  ) => {
    // A line its voice said is captioned under its own key, never none.
    let caption = said && key == undefined ? undefined : captions.get(key)?.line
    if (caption) captions.delete(key)
    return note(text, {
      said,
      ...caption ? { caption } : {},
      ...parts?.length ? { parts } : {},
      ...!said && others?.heard() ? { heard: true } : {},
    })
  }
  let localZone = ticket.room ? undefined : async () => {
    let [{ kept }, { zoneOf }] = await Promise.all([
      import('./whereabouts.ts'),
      import('@yaks/friends/located'),
    ])
    return zoneOf(await kept(env), ticket.person)
  }
  let zone: Promise<string | undefined> | undefined
  let glance = {
    store: operator.store,
    space: space.eid,
    person: ticket.person,
    dir: directoryOf(env.STORE),
    zone: () =>
      zone ??= localZone?.().catch((e) => {
        defect(e, { ...CALL, request: 'call local time' })
        return undefined
      }) ?? Promise.resolve(undefined),
  }
  let looked = [
    ...proven ? looks(glance) : [],
    ...ticket.browser ? [paged(ticket)] : [],
  ]
  let name = space.operator ?? 'the Operator'
  // The platform whose voice room the call is, which changes when it speaks.
  let roomTitle = ticket.room
    ? (await import('./chat.ts')).PLATFORMS.get(ticket.room.via)?.title
    : undefined
  let tools = [ASK, TAKE_NOTES, ...looked.map(({ read: _, ...tool }) => tool)]
  // A duplex model whose Operator picked a larger model on its provider's
  // side hands its work there, offered the Operator's own tools through the
  // caller's reach; where those cannot be read, the call goes on handing its
  // work to the Operator.
  let t = talkerOf(setup.provider, setup.model)
  // A browser that offered to connect itself, to a model that takes it,
  // carries its own audio and lets the model see its camera or screen.
  let sees = !!ticket.browser?.rtc && (t?.duplex ? !!t.webrtc : false)
  let own = proven && t?.duplex && t.backends.includes(setup.backend)
    ? await operator.tools(
      { person: ticket.person },
      space,
      // A voice room's caller has no number to text approvals to: they go
      // where a room's do.
      ticket.room ? undefined : ticket.from,
    ).catch((e) => {
      defect(e, CALL)
      return undefined
    })
    : undefined
  // What a talking model knows as its session opens: the time and the
  // newest of the conversation, in its instructions. Appended to a stream
  // already open, GPT-Live speaks up, and said it aloud after the greeting.
  let known = !proven
    ? UNPROVEN
    : setup.talks
    ? await recentText(glance)
    : undefined
  words = callWords([space.operator ?? '', ...await naming])
  let how: {
    instructions: string
    tools: Tool[]
    backend?: Backend
    words: string[]
    language?: string
    addressed: (words: string) => boolean
    listening?: boolean
    eagerness?: Eagerness
  } = {
    instructions: [
      instructed(name, setup.duplex, roomTitle, !!ticket.browser, sees),
      spokenIn(ticket.languages?.[0]),
      FIXED,
      known,
    ].filter(Boolean).join('\n\n'),
    tools,
    // The names its hearing expects. Words that name it are said to
    // it, as in a group text (@yaks/session/turn), and so are words its name
    // was misheard as ("Amber" for "Ember", @yaks/speech `heardAs`). In a
    // voice room it always only listens, and speaks when named or when it
    // chooses to answer (@yaks/speech `talk`).
    words,
    ...ticket.languages?.[0] ? { language: ticket.languages[0] } : {},
    addressed: (words) =>
      named(words, [name, 'operator']) || heardAs(words, name),
    // In a room it chimes in least readily, leaving pauses to the people.
    ...ticket.room ? { listening: true, eagerness: 'low' as const } : {},
    ...own
      ? {
        backend: {
          model: setup.backend,
          instructions: `${
            backed(name, new Date(), await glance.zone())
          } For web research, use the ask tool.\n\n${FIXED}\n\n${safetyStance} Call odd_report with route safety to report it.`,
          webSearch: false,
          tools: [
            ...tools,
            ...own.tools.filter((o) => !tools.some((m) => m.name == o.name)),
          ],
        },
      }
      : {},
  }
  return {
    around,
    asking,
    /** the browser connects to the talking model itself (`connect`) */
    sees,
    begin: (made: Call) => {
      // What the Operator writes as it works is as private as its answer.
      if (!proven) made = { ...made, unproven: true, typed: () => {} }
      call = made
      made.id = ticket.call
      live.set(key, made)
    },
    /** what a talking model is set up with: who it is, and its tools */
    how,
    /** A call heard by a transcriber and spoken through text-to-speech. */
    converses: (more: Pick<Talk, 'stream' | 'listen' | 'say'>) => {
      if (opens.began) note('', { began: true })
      return converse({
        ...around,
        ...more,
        ask: asking(setup.model, ticket.call),
        note: transcribed,
        hearing,
        ack: ACKS,
      })
    },
    /** a talking model's call, `talk` opening its stream */
    talks: (more: Pick<Talking, 'stream' | 'say'>, talk: Talking['talk']) => {
      if (opens.began) note('', { began: true })
      return talking({
        ...around,
        ...more,
        verbatim: !!ticket.browser,
        activity: o.activity,
        failed: o.failed,
        looks: looked,
        // Behind a talking model the Operator answers with the fastest model.
        ask: asking(CALL_MODELS[0], ticket.call),
        note: transcribed,
        hearing,
        saying: (text, key, start) => hearing(text, key, start, true),
        notes: () => keeping('', { notes: true }),
        tools: own,
        talk,
      })
    },
  }
}

// The names a space's caller may say besides its Operator's: its address, the
// apps and the people they can see there.
let namesOf = async (
  dir: Pick<Directory, 'reachable' | 'role' | 'persons' | 'read'>,
  space: Space,
  person: string,
): Promise<string[]> => {
  let [apps, role] = await Promise.all([
    dir.reachable(person),
    dir.role(space, person),
  ])
  let seats = await seatsAs(dir, space, person, role)
  return [
    `${space.slug}.${PLATFORM}`,
    space.title,
    ...apps.filter((a) => a.space.eid == space.eid).map((a) =>
      a.app.title || a.app.slug
    ),
    ...seats.map((s) => (s.member as { person: { name: string } }).person.name),
  ]
}

let part = (b: Bundle, name: string) => b[name] as Comp | undefined

/**
 * What was said on a call, a line each, oldest first, from the rows its
 * conversation kept of it (`Operator.note`): the caller's words as heard,
 * under who spoke in a voice room, and its voice's under `name`. Where it
 * began, that notes were asked for, and what its voice asked the Operator
 * are no one's words aloud.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { transcriptOf } from './operator-calls.ts'
 * let row = (seq: number, call: object, body = '') => ({
 *   entity: { eid: `e${seq}` }, entry: { session: 's', seq },
 *   operator_call: { call: 'c', ...call }, content: { body },
 * })
 * equal(transcriptOf([
 *   row(3, {}, 'Ann: Ship it Friday.'),
 *   row(1, { began: true }, 'They called you.'),
 *   row(2, { said: true }, 'Hello.'),
 *   row(4, { notes: true }, 'Notes were asked for.'),
 *   row(5, { asked: true }, 'Book the hall'),
 * ], 'Ember'), ['Ember: Hello.', 'Ann: Ship it Friday.'])
 * ```
 */
export let transcriptOf = (rows: Bundle[], name: string) =>
  rows.toSorted((a, b) =>
    Number(part(a, 'entry')?.seq) - Number(part(b, 'entry')?.seq)
  ).flatMap((b) => {
    let called = part(b, 'operator_call')
    let body = String(part(b, 'content')?.body ?? '').trim()
    if (!called || called.began || called.notes || called.asked || !body) {
      return []
    }
    return [called.said ? `${name}: ${body}` : body]
  })

/**
 * Notes of `call`, written now from every line its conversation kept
 * (`transcriptOf`), when they were asked for on it (`TAKE_NOTES`, chat-voice
 * `voice_notes`), or `always`: the call's lines go to the Operator in that
 * conversation on the `notes` channel, about the line where the call began,
 * whose answer is kept as a doc their conversation names
 * (operator-channels.ts, @yaks/operator/operator-docs). Lines written into notes once are not
 * again: the request is named by the call and how many lines it had. Answers
 * whether a request was written.
 */
export let notesOf = async (
  store: Pick<Operator['store'], 'g'>,
  space: Space,
  ticket: Pick<Ticket, 'person' | 'via' | 'to'>,
  call: string,
  always = false,
) => {
  let rows = await store.g.read(q`.operator_call.call=${call}&*`)
  if (!always && !rows.some((r) => part(r, 'operator_call')?.notes)) {
    return false
  }
  let lines = transcriptOf(rows, space.operator ?? 'the Operator')
  if (!lines.length) return false
  let began = rows.find((r) => part(r, 'operator_call')?.began)
  await receive(
    store as Operator['store'],
    {
      space: space.eid,
      person: ticket.person,
      channel: NOTES,
      via: ticket.via,
      reply_to: ticket.to,
      ...began ? { about: began.entity.eid } : {},
    },
    lines.join('\n'),
    {
      id: requestId(space.eid, `notes ${call} ${lines.length}`),
      title: 'Notes of the call',
      heard: true,
    },
  )
  return true
}

/** The line a call's audio streams over, and how it is hung up: a phone
 * provider's, or a chat platform's voice room, which hanging up leaves. */
let lineOf = async (env: Env, ticket: Ticket) => {
  if (ticket.room) {
    let { PLATFORMS, leaveVoice } = await import('./chat.ts')
    let voice = PLATFORMS.get(ticket.room.via)?.voice
    let room = ticket.room
    return voice && {
      line: voice.line,
      hangup: () => leaveVoice(env, room),
    }
  }
  let phone = await phoneAt(env, { via: ticket.via })
  let caller = phone?.caller
  return phone?.line && caller && {
    line: phone.line,
    hangup: () => caller().hangup(ticket.call),
  }
}

/**
 * `/operator/call` in the space's object: the provider's stream accepted,
 * and the conversation run on it until the call ends.
 */
export let answering = async (
  env: Env,
  operator: Operator,
  space: Space,
  ticket: Ticket,
  armed: () => Promise<void> | undefined,
): Promise<Response> => {
  let seen = space
  env = await keyed(env)
  space = await settled(operator.store.g, bases(env), seen)
  let browser = ticket.browser
  let setup = browser
    ? realtimeSetup(env, space, ticket.languages)
    : setupOf(env, space, ticket.languages)
  let speech = setup && await speechOf(env, setup.provider)
  let refused = async () => {
    let { spaceNow } = await import('./model-spend.ts')
    return refusedSpend(await spaceNow(env, space.eid), 'models', env)
  }
  if (browser) {
    let message = !setup || !speech
      ? 'Realtime voice is unavailable.'
      : callOf(space.eid, ticket.person)
      ? 'A voice call is already active.'
      : await refused() ?? await paused(env, setup.provider)
    if (message) {
      return voiceSocket((wire) => {
        wire.send(JSON.stringify({ error: message }))
        wire.close(1000)
      })
    }
  }

  return await openCall(env, operator, space, ticket, armed, {
    seen,
    setup,
    speech,
    browser: browser ? refused : undefined,
  })
}

let voiceSocket = async (start: (wire: Upgraded) => void | Promise<void>) => {
  let pair = new WebSocketPair()
  pair[1].accept()
  try {
    await start(pair[1])
  } catch (error) {
    pair[1].close(1011)
    throw error
  }
  return new Response(
    null,
    { status: 101, webSocket: pair[0] } as ResponseInit & {
      webSocket: unknown
    },
  )
}

let openCall = async (
  env: Env,
  operator: Operator,
  space: Space,
  ticket: Ticket,
  armed: () => Promise<void> | undefined,
  options: {
    seen: Space
    setup?: ReturnType<typeof setupOf>
    speech?: Awaited<ReturnType<typeof speechOf>>
    browser?: () => Promise<string | null>
  },
) => {
  let { setup, speech, seen, browser } = options
  let held = ticket.browser
    ? {
      line: {
        ...browserLine,
        frame: (data: string) => {
          let app = browserApp(data)
          if (app !== undefined) ticket.browser!.app = app || undefined
          // The caller began sharing their camera or screen, or stopped.
          let video = /^video:(camera|screen)?$/.exec(data)
          if (video) {
            let call = callOf(space.eid, ticket.person)
            if (call?.id == ticket.call) call.seeing?.(video[1])
            return {}
          }
          let page = browserPage(data)
          if (page !== undefined) {
            // Read when asked (`PAGE`): told to a talking model as it moves,
            // GPT-Live speaks up about it.
            ticket.browser!.page = page ?? undefined
            return {}
          }
          return browserLine.frame(data)
        },
      },
    }
    : await lineOf(env, ticket)
  if (!held || !setup || !speech) {
    defect(
      new Error(
        `A call's stream was refused: ${
          speech ? `no line on ${ticket.via}` : 'speech is off'
        }`,
      ),
      CALL,
    )
    return new Response(null, { status: 404 })
  }
  let { line } = held
  if (!browser) passed(ticket.at, setup.provider)
  // A provider that hears no stream (ElevenLabs) speaks the call while
  // another hears it.
  let hears = setup.talks ? speech : await speechOf(env, setup.hears) ?? speech
  return voiceSocket(async (wire) => {
    let send = (message: object) => wire.send(JSON.stringify(message))
    // A browser that connects itself sends its offer as its socket opens,
    // heard from the start, before the call is set up.
    let offer = ticket.browser?.rtc
      ? new Promise<string>((resolve) =>
        wire.addEventListener('message', ({ data }) => {
          let said = String(data)
          if (said.startsWith('offer:')) resolve(said.slice(6))
        })
      )
      : undefined
    let gone = false
    wire.addEventListener('close', () => void (gone = true))
    let hangup = 'hangup' in held
      ? held.hangup
      : () => Promise.resolve().then(() => wire.close(1000))
    let c = await calling(env, operator, space, ticket, armed, {
      setup,
      perMinute: line.perMinute,
      hangup,
      line: ticket.via,
      ...browser
        ? {
          drain: 1800,
          failed: () => send({ error: 'Voice call interrupted. Try again.' }),
          activity: (state: VoiceState) => send({ state }),
          charge: async ({ heard }: Parameters<Around['charge']>[0]) => {
            if (heard <= 0) return
            await countedSpend(env, space, heard, 0, new Date(), 'voice')
            let error = await browser()
            if (!error || !callOf(space.eid, ticket.person)) return
            if (callOf(space.eid, ticket.person)?.id != ticket.call) return
            send({ error })
            wire.close(1000)
          },
        }
        : {},
    })
    let stream = { wire, line }
    let say = saying(
      env,
      seen,
      operator.store.g,
      line.format,
      setup,
      ticket.person,
    )
    // Preparation may have yielded to another tab's new call.
    if (browser && callOf(space.eid, ticket.person)) {
      send({ error: 'A voice call is already active.' })
      wire.close(1000)
      return
    }
    // A session the browser connects to itself: the stream attaches beside it.
    let begin = (session?: { id: string; model: string }) => {
      c.begin(
        setup.talks
          // A duplex model says its own filler lines too, in the voice and
          // manner it says everything else; synthesized by another model,
          // they sounded like someone else. A turned model says nothing while
          // its tool runs, so another model says them in its voice.
          ? c.talks(
            { stream, ...setup.duplex ? {} : { say } },
            (told, opens) =>
              talk({
                ...speech,
                ...c.how,
                format: line.format,
                model: session?.model ?? setup.model,
                voice: setup.voice,
                speed: setup.speed,
                interruptible: !!browser,
                told,
                opens,
                ...session ? { session: session.id } : {},
                open: upgraded,
              }),
          )
          : c.converses({
            stream,
            listen: (told) =>
              turns({
                ...hears,
                words: c.how.words,
                format: line.format,
                told,
                open: upgraded,
              }),
            say,
          }),
      )
      if (browser) send({ ready: true })
    }
    // A model that takes no WebRTC hears the browser over its socket.
    if (!offer || !c.sees) return begin()
    // The browser's offer answered, it connects to the model itself.
    offer.then(async (sdp) => {
      let made = await connect({
        ...speech,
        ...c.how,
        model: setup.model,
        voice: setup.voice,
        speed: setup.speed,
        interruptible: true,
        opens: c.around.hello,
        sdp,
      })
      if (gone) return
      if (callOf(space.eid, ticket.person)) {
        send({ error: 'A voice call is already active.' })
        return wire.close(1000)
      }
      send({ answer: made.sdp })
      begin({ id: made.session, model: made.model })
    }).catch((error) => {
      defect(error, CALL)
      if (gone) return
      send({ error: 'Voice call interrupted. Try again.' })
      wire.close(1000)
    })
  })
}

/** The browser's signed-in door to the same call a phone opens. */
export let browserCall = async (
  env: Env,
  operator: Operator,
  space: Space,
  person: string,
  request: Request,
  armed: () => Promise<void> | undefined,
): Promise<Response> => {
  let asked = new URL(request.url).searchParams
  let app = asked.get('app') ?? ''
  let answer = await answering(env, operator, space, {
    space: space.eid,
    person,
    call: mint(),
    from: '',
    to: '',
    via: BROWSER_VOICE,
    at: Date.now(),
    browser: {
      ...SLUG.test(app) ? { app } : {},
      ...asked.has('rtc') ? { rtc: true } : {},
    },
    languages: browserLanguages(request.headers.get('accept-language') ?? ''),
  }, armed)
  // A frame's socket bears its ticket beside the platform's subprotocol,
  // which the 101 names, as a browser requires (@yaks/identity/socket-door).
  if (answer.status != 101 || !protocolled(request)) return answer
  let headers = new Headers(answer.headers)
  headers.set('sec-websocket-protocol', PROTOCOL)
  return headed(answer, headers)
}

/**
 * A call's speech, its voice and pace read off the Operator's persona as
 * each line is said, so a voice it sets during the call is heard on its next
 * line, the call going on. The call's model stays the one it began with,
 * and a voice whose provider is off here gives way to the call's first.
 * It is the work of `person`, the one on the call.
 */
export let saying = (
  env: Env,
  space: Space,
  g: Parameters<typeof settled>[0],
  format: Line['format'],
  first: ReturnType<typeof setupOf>,
  person?: string,
) =>
async (text: string, signal?: AbortSignal) => {
  env = await keyed(env)
  let now = setupOf(env, {
    ...await settled(g, bases(env), space),
    voice_model: first.model,
  })
  let setup = isOn(env, now.provider) ? now : first
  return (await speaking(env, space, text, {
    provider: setup.provider,
    format,
    voice: setup.voice,
    speed: setup.speed,
    model: setup.speaker,
    person,
    signal,
  })).body
}

/** The `voice` channel: an answer spoken on the call it was asked on, or,
 * when the call has ended, texted to a caller who agreed to texts and kept
 * in their conversation otherwise; a voice room's only kept. On a call
 * nothing proves the caller of, it goes the way it would once the call ended,
 * and the caller hears only where it went. */
export let voiced = async (
  env: Env,
  request: { space: string; person: string; via?: string; call?: string },
  text: string,
  texted: () => Promise<{ id?: string }>,
) => {
  let call = callOf(request.space, request.person)
  let on = call && (!request.call || !call.id || call.id == request.call)
    ? call
    : undefined
  if (on && !on.unproven) {
    on.answered(text)
    return {}
  }
  // A voice room's answer, once the room was let go, is kept in its
  // conversation: nobody there agreed to texts.
  let { PLATFORMS } = await import('./chat.ts')
  if (request.via == BROWSER_VOICE || PLATFORMS.has(request.via ?? '')) {
    return {}
  }
  try {
    let agreed = await directoryOf(env.STORE).texting(request.person)
    let sent = agreed ? await texted() : {}
    on?.answered(agreed ? APART.texted : APART.kept)
    return sent
  } catch (error) {
    on?.answered(APART.unsent)
    throw error
  }
}
