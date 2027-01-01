// A call with a space's Operator, in the object its Operator runs in, however
// its audio travels: a phone's line, a browser's socket, a chat platform's
// voice room, or a talking model's own line (operator-carried.ts).
//
// The Operator's setup (@yaks/speech/choices `setupOf`: its voice, which names
// the provider, and the model that answers) says how the call runs, the same
// for every provider. Around the Operator's own model (@yaks/speech/converse),
// the provider hears the caller a turn at a time, each turn goes to their one
// conversation as the `voice` channel, and what the Operator writes is spoken a
// sentence at a time as it is written (`typed`). With a model that hears and
// speaks itself (@yaks/speech/talking), the call's audio goes to that model,
// which answers small talk itself and asks the Operator, through the same
// conversation, for anything it does or knows. Every line said on it is kept in
// that conversation too, starting no turn (operator-runtime.ts `note`): the
// caller's as theirs, and the model's as the Operator's own words.
//
// A call has one greeting, in the Operator's own words
// (operator-call-opening.ts), said as it is answered, and the caller is heard
// only once it has played (@yaks/speech `first`), so a hello of theirs or the
// sound of the line picking up is no turn answered with a second greeting in
// other words. Around the Operator's own model it is
// spoken here; a talking model's stream opens on it (`talk`'s `opens`).
//
// Anyone can show a number that is someone else's, and whoever does hears the
// call. So where the person wearing it holds a seat in the space or a role on
// an app of it (operator-phoned.ts `holdsIn`), a call the carriers did not
// vouch for (`vouched`) says nothing private: its voice is told nothing of the
// person and holds no tool that reads, and what the Operator answers is texted
// to the number (`voiced`), which only its own phone reads. A caller who holds
// nothing there is a guest, vouched for or not: their turns read only what
// anyone may, so they are answered aloud, by a voice with no status tools.
// Where nobody vouched for the number, the turns are also a conversation of
// the call's own (operator-root.ts `callAt`), with none of what was said from
// that number before, and only what that conversation writes is spoken.
//
// A call lasts at most MINUTES, and what it costs (the line, what was heard
// and what was said) is charged to the space as it goes: what is said as it
// is said, the line and what was heard every CHARGED and as the call ends,
// so an object restarted under a call loses at most that much of its charge,
// and the stream opened again charges only its own.
import { refusedSpend } from '@yaks/billing/standing'
import { countedSpend } from '@yaks/billing/counted-spend'
import { spaceNow } from '@yaks/billing/model-spend'
import { leaveVoice } from '@yaks/chat/bots'
import { guestOf, linked } from '@yaks/chat/people'
import { basicsOf } from '@yaks/chat/reads'
import { browserLanguages } from '@yaks/copy'
import { type Clock, system } from '@yaks/fp'
import { mint } from '@yaks/graph'
import type { Bundle, Comp } from '@yaks/graph'
import { PROTOCOL } from '@yaks/identity/socket-bearer'
import { protocolled } from '@yaks/identity/socket-door'
import { seatsAs } from '@yaks/member/space-people'
import type { Line } from '@yaks/phone'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { PLATFORM, SLUG } from '@yaks/platform/names'
import { line as q } from '@yaks/query'
import {
  isOn,
  onHere,
  passed,
  paused,
  speechOf,
} from '@yaks/serving/speech-account'
import { named } from '@yaks/session/turn'
import {
  type Backend,
  connect,
  type Eagerness,
  type Fragment,
  heardAs,
  type Setup,
  type Spoken,
  talk,
  talkerOf,
  turns,
  written,
} from '@yaks/speech'
import { ahead } from '@yaks/speech/ahead'
import { type Around, type Call, dropped, RESUMED } from '@yaks/speech/call'
import { CALL_MODELS, realtimeSetup, setupOf } from '@yaks/speech/choices'
import { converse, type Conversing } from '@yaks/speech/converse'
import { type Talking, talking } from '@yaks/speech/talking'
import { defect } from '@yaks/workerd/defects'
import {
  type Open,
  paired,
  type Socket,
  tied,
  upgrading,
} from '@yaks/workerd/socket'
import { headed } from '@yaks/workerd/upgrade'
import { ownerOf } from './operator-access.ts'
import {
  ACKS,
  ANOTHER,
  APART,
  ASK,
  backed,
  FIXED,
  instructed,
  opening,
  paged,
  spokenIn,
  TAKE_NOTES,
  type Ticket,
  vouched,
} from './operator-call-words.ts'
import type { CallsHost } from './operator-calls-host.ts'
import { callerOf, firstWords, toldOf } from './operator-call-opening.ts'
import { NOTES } from './operator-framings.ts'
import { looks } from './operator-glance.ts'
import { requestId } from './operator-letters.ts'
import { bases, settled } from './operator-persona.ts'
import { receive } from './operator-receive.ts'
import { callAt } from './operator-root.ts'
import type { Operator } from './operator-runtime.ts'
import { safetyStance } from './operator-safety.ts'
import { speakers, type Speaking } from './operator-speakers.ts'
import type { VoiceLine } from './operator-talk.ts'
import {
  BROWSER_VOICE,
  browserApp,
  browserLine,
  browserPage,
  callWords,
  type VoiceState,
} from './operator-voice.ts'
import { calledOn } from './operator-source.ts'

let CALL = { request: 'operator call' }

// A tool a talking model is given.
type Tool = Setup['tools'][number]

// The calls this object carries, by space and person: one each.
let live = new Map<string, Live>()
let keyOf = (space: string, person: string) => `${space} ${person}`

/** A call as this object keeps it: the provider's name for it, and whether
 * it may not say its person's things ({@link vouched}), so answers are
 * texted. `session` is the only one it speaks for, where its caller may not be
 * the person it is kept by. */
export type Live = Call & { id: string; unproven?: true; session?: string }

/** The call a person is on with this space's Operator, if any. */
export let callOf = (space: string, person: string): Live | undefined =>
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
  if (call?.session && call.session != session) return
  return call?.waiting() ? call : undefined
}

/** Words an Operator session wrote: spoken on the call waiting on it. */
export let typed = async (
  store: Parameters<typeof ownerOf>[0],
  session: string,
  text: string,
): Promise<void> => (await waitingOn(store, session))?.typed(text)

/** An Operator session's model ended a step, such as before a tool call:
 * what it wrote is said on the call waiting on it now. */
export let stepped = async (
  store: Parameters<typeof ownerOf>[0],
  session: string,
  willCall: boolean,
): Promise<void> => (await waitingOn(store, session))?.paused(willCall)

/** A client socket as Workers open one, its events run in the call's
 * invocation (@yaks/workerd/socket). */
export let upgraded: Open = upgrading(CALL)

/** Who began speaking in a voice room: the person their account is linked
 * to or the guest it speaks as (@yaks/chat/people `guestOf`), and their name.
 */
let speakingIn = async (
  host: CallsHost,
  room: NonNullable<Ticket['room']>,
  account: string,
): Promise<Speaking> => {
  let platform = host.chat.platforms.get(room.via)!
  let [mine, basics] = await Promise.all([
    linked(host.chat, platform, account),
    basicsOf(host.chat, room.via, room, [account]).catch((e) => {
      defect(e, CALL)
      return undefined
    }),
  ])
  let known = mine ? await host.directory().known(mine) : undefined
  return {
    person: mine ?? await guestOf(host.chat, room.via, account),
    linked: !!mine,
    name: known?.name ||
      basics?.people.find((p) => p.id == account)?.name ||
      'someone',
  }
}

/** What a talking model is set up with: who it is, and its tools. */
export type How = {
  instructions: string
  tools: Tool[]
  backend?: Backend
  words: string[]
  language?: string
  addressed: (words: string) => boolean
  listening?: boolean
  eagerness?: Eagerness
}

/** A call as {@link calling} makes it ready, before its stream opens. */
export type OnCall = {
  around: Omit<Around, 'stream' | 'ask'>
  asking: (model: string, call?: string) => (said: string) => Promise<void>
  /** the browser connects to the talking model itself (`connect`) */
  sees: boolean
  /** make the call this object's */
  begin: (made: Call) => void
  how: How
  /** a call heard by a transcriber and spoken through text-to-speech */
  converses: (more: Pick<Conversing, 'stream' | 'listen' | 'say'>) => Call
  /** a talking model's call, `talk` opening its stream */
  talks: (
    more: Pick<Talking, 'stream' | 'say'>,
    talk: Talking['talk'],
  ) => Call
}

/**
 * What a call to `space`'s Operator shares however its audio travels: what
 * the caller says asked of the Operator, what it used charged at the line's
 * `perMinute`, how its turns were timed logged as it ends, and a talking
 * model's call (`talks`), its lines kept in their conversation and its tools
 * the Operator's status and `ask`. `begin` makes the call this object's.
 */
export let calling = async (
  host: CallsHost,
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
): Promise<OnCall> => {
  let { setup } = o
  let proven = vouched(ticket)
  let caller = await callerOf(host, operator, space, ticket)
  let { holds, role, known, aloud, apart } = caller
  let opens = opening(
    proven ? ticket : { ...ticket, first: undefined },
    space.operator ?? 'your Operator',
    Date.now(),
    dropped(ticket.call),
    setup.talks,
  )
  let turn = 0
  let key = keyOf(space.eid, ticket.person)
  let call: Live | undefined
  // In a voice room, who spoke last: the words asked of the Operator are
  // theirs, as a room's are their writer's, and the call is told their name.
  // An ask, or a line kept, that may carry someone else's words is `heard`
  // and steers its turn (operator-steering.ts `steering`).
  let room = ticket.room
    ? speakers({
      identify: (account) => speakingIn(host, ticket.room!, account),
      named: (name) => call?.spoke?.(name),
      report: (error) => defect(error, CALL),
    })
    : undefined
  // The space's own names, for a known caller: read while the rest of the
  // call is made ready, and a call goes on without names it cannot read.
  let naming = known
    ? namesOf(host.directory(), space, ticket.person).catch((e) => {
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
    let asked = room?.asking()
    let app = ticket.browser?.app
    let { page: beside, ...context } = ticket.browser?.page ?? {}
    let heard = !!asked?.heard
    let writer = await asked?.writer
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
    ...room ? { spoke: room.spoke } : {},
    hello: opens.hello,
    report: (error: unknown) => defect(error, CALL),
    minutes: opens.minutes,
    drain: o.drain,
    ...ticket.browser ? { browser: true } : {},
    charge: o.charge ??
      (({ seconds, heard }: Parameters<Around['charge']>[0]) =>
        countedSpend(
          host.ledger().write,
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
        ...apart ? { apart } : {},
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
      ...!said && room?.heard() ? { heard: true } : {},
    })
  }
  let localZone = ticket.room ? undefined : async () => {
    let { zoneOf } = await import('@yaks/friends/located')
    return zoneOf(await host.whereabouts(), ticket.person)
  }
  let zone: Promise<string | undefined> | undefined
  let glance = {
    store: operator.store,
    space: space.eid,
    person: ticket.person,
    dir: host.directory(),
    zone: () =>
      zone ??= localZone?.().catch((e) => {
        defect(e, { ...CALL, request: 'call local time' })
        return undefined
      }) ?? Promise.resolve(undefined),
  }
  let looked = [
    ...known ? looks(glance) : [],
    ...ticket.browser ? [paged(ticket)] : [],
  ]
  let name = space.operator ?? 'the Operator'
  // The platform whose voice room the call is, which changes when it speaks.
  let roomTitle = ticket.room
    ? host.chat.platforms.get(ticket.room.via)?.title
    : undefined
  // Notes are kept in the space, for those who write there.
  let tools = [
    ASK,
    ...holds == 'seat' ? [TAKE_NOTES] : [],
    ...looked.map(({ read: _, ...tool }) => tool),
  ]
  // A duplex model whose Operator picked a larger model on its provider's
  // side hands its work there, offered the Operator's own tools through the
  // caller's reach; where those cannot be read, the call goes on handing its
  // work to the Operator.
  let t = talkerOf(setup.provider, setup.model)
  // A browser that offered to connect itself, to a model that takes it,
  // carries its own audio and lets the model see its camera or screen.
  let sees = !!ticket.browser?.rtc && (t?.duplex ? !!t.webrtc : false)
  let own = known && t?.duplex && t.backends.includes(setup.backend)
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
  let told = await toldOf(caller, ticket, glance, setup.talks)
  words = callWords([space.operator ?? '', ...await naming])
  let how: How = {
    instructions: [
      instructed(
        name,
        setup.duplex,
        roomTitle,
        !!ticket.browser,
        sees,
        role,
      ),
      spokenIn(ticket.languages?.[0]),
      FIXED,
      ...told,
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
          } For web research, use the ask tool.${
            ticket.browser || ticket.room ? '' : `\n\n${ANOTHER}`
          }\n\n${FIXED}\n\n${safetyStance} Call odd_report with route safety to report it.`,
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
      call = {
        ...made,
        id: ticket.call,
        // What the Operator writes as it works is as private as its answer.
        ...aloud ? {} : { unproven: true, typed: () => {} },
        ...apart
          ? { session: callAt(space.eid, ticket.person, ticket.call) }
          : {},
      }
      live.set(key, call)
    },
    /** what a talking model is set up with: who it is, and its tools */
    how,
    /** A call heard by a transcriber and spoken through text-to-speech. */
    converses: (more: Pick<Conversing, 'stream' | 'listen' | 'say'>) => {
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
        names: {
          ask: ASK.name,
          notes: TAKE_NOTES.name,
          answers: 'the Operator',
        },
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
    dir.reachable(person, true),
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
 * import { transcriptOf } from '@yaks/operator/operator-calls'
 * let row = (seq: number, call: object, body = '', more: object = { notice: {} }) => ({
 *   entity: { eid: `e${seq}` }, entry: { session: 's', seq },
 *   voice_call: { call: 'c', ...call }, content: { body }, ...more,
 * })
 * equal(transcriptOf([
 *   row(3, {}, 'Ann: Ship it Friday.'),
 *   row(1, { began: true }, 'They called you.'),
 *   row(2, {}, 'Hello.', { notice: { own: true } }),
 *   row(4, { notes: true }, 'Notes were asked for.'),
 *   row(5, {}, 'Book the hall', {}),
 * ], 'Ember'), ['Ember: Hello.', 'Ann: Ship it Friday.'])
 * ```
 */
export let transcriptOf = (rows: Bundle[], name: string): string[] =>
  rows.toSorted((a, b) =>
    Number(part(a, 'entry')?.seq) - Number(part(b, 'entry')?.seq)
  ).flatMap((b) => {
    let called = calledOn(b)
    let body = String(part(b, 'content')?.body ?? '').trim()
    if (!called || called.began || called.notes || called.asked || !body) {
      return []
    }
    return [called.said ? `${name}: ${body}` : body]
  })

/**
 * Notes of `call`, written now from every line its conversation kept
 * (`transcriptOf`), when they were asked for on it (`TAKE_NOTES`,
 * operator-voice-rooms `voice_notes`), or `always`: the call's lines go to the
 * Operator in that conversation on the `notes` channel, about the line where
 * the call began, whose answer is kept as a doc their conversation names
 * (operator-channels.ts, operator-docs.ts). Lines written into notes once are
 * not again: the request is named by the call and how many lines it had.
 * Answers whether a request was written.
 */
export let notesOf = async (
  store: Pick<Operator['store'], 'g'>,
  space: Space,
  ticket: Pick<Ticket, 'person' | 'via' | 'to'>,
  call: string,
  always = false,
): Promise<boolean> => {
  let rows = await store.g.read(
    q`(.voice_call.call=${call}|.operator_call.call=${call})&*`,
  )
  if (!always && !rows.some((r) => calledOn(r)?.notes)) {
    return false
  }
  let lines = transcriptOf(rows, space.operator ?? 'the Operator')
  if (!lines.length) return false
  let began = rows.find((r) => calledOn(r)?.began)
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
let lineOf = async (host: CallsHost, ticket: Ticket) => {
  if (ticket.room) {
    let voice = host.chat.platforms.get(ticket.room.via)?.voice
    let room = ticket.room
    return voice && {
      line: voice.line,
      hangup: () => leaveVoice(host.chat, room),
    }
  }
  let phone = await host.phoneAt({ via: ticket.via })
  let caller = phone?.caller
  return phone?.line && caller && {
    line: phone.line,
    hangup: () => caller().hangup(ticket.call),
  }
}

// A call made ready while it rings: `begin` runs it on its line.
type Ready = {
  began: Promise<void>
  begin: (wire: Socket) => void
  lost: () => Error | undefined
  cancel: () => void
}

// Those this object holds, by the provider's name for each.
let readied = new Map<string, Promise<Ready | undefined>>()

// A talking model's call set up whole, its stream open and its greeting under
// way. One whose line never opens is let go, and what its model cost charged.
let readying = async (
  host: CallsHost,
  operator: Operator,
  seen: Space,
  space: Space,
  ticket: Ticket,
  armed: () => Promise<void> | undefined,
  setup: ReturnType<typeof setupOf>,
  time: Clock,
): Promise<Ready | undefined> => {
  let [speech, held] = await Promise.all([
    speechOf(await host.keyed(), setup.provider),
    lineOf(host, ticket),
  ])
  if (!speech || !held) return
  let { line, hangup } = held
  passed(ticket.at, setup.provider)
  let c = await calling(host, operator, space, ticket, armed, {
    setup,
    perMinute: line.perMinute,
    hangup,
    line: ticket.via,
  })
  let early = ahead(line.format, (told) =>
    talk({
      ...speech,
      ...c.how,
      format: line.format,
      model: setup.model,
      voice: setup.voice,
      speed: setup.speed,
      told,
      opens: c.around.hello,
      open: upgraded,
    }), time)
  let say = saying(
    host,
    seen,
    operator.store.g,
    line.format,
    setup,
    ticket.person,
  )
  return {
    began: early.began,
    lost: early.lost,
    begin: (wire) =>
      c.begin(c.talks(
        {
          stream: { wire: tied(wire, CALL), line },
          ...setup.duplex ? {} : { say },
        },
        early.join,
      )),
    cancel: time.after(RESUMED, () => {
      readied.delete(ticket.call)
      let { dollars } = early.close()
      c.around.charge({ seconds: 0, heard: dollars })
        .catch((e) => defect(e, CALL))
    }),
  }
}

/**
 * `/operator/ringing` in the space's object: a call made ready while it rings.
 * A talking model's is answered as its first sound comes, which the line plays
 * as it opens. Another model's first words are written, and answered.
 */
export let ringing = async (
  host: CallsHost,
  operator: Operator,
  seen: Space,
  ticket: Ticket,
  armed: () => Promise<void> | undefined,
  time: Clock = system,
): Promise<string> => {
  let env = await host.keyed()
  let space = await settled(operator.store.g, bases(host.meta()), seen)
  let setup = setupOf(onHere(env), space, ticket.languages)
  if (!setup.talks) return await firstWords(host, operator, space, ticket)
  if (callOf(space.eid, ticket.person)?.id == ticket.call) return ''
  // A ring sent again waits on the call already being made ready.
  let ready = readied.get(ticket.call)
  if (!ready) {
    ready = readying(host, operator, seen, space, ticket, armed, setup, time)
    readied.set(ticket.call, ready)
    let none = () => void readied.delete(ticket.call)
    ready.then((made) => made || none(), none)
  }
  await (await ready)?.began
  return ''
}

/**
 * `/operator/call` in the space's object: the provider's stream accepted,
 * and the conversation run on it until the call ends.
 */
export let answering = async (
  host: CallsHost,
  operator: Operator,
  space: Space,
  ticket: Ticket,
  armed: () => Promise<void> | undefined,
): Promise<Response> => {
  // Made ready while it rang, or nearly: waited for rather than begun again.
  let ready = await readied.get(ticket.call)?.catch(() => undefined)
  if (ready && readied.delete(ticket.call)) {
    ready.cancel()
    let lost = ready.lost()
    if (!lost) return paired(ready.begin)
    defect(lost, CALL)
  }
  let seen = space
  let env = await host.keyed()
  space = await settled(operator.store.g, bases(host.meta()), seen)
  let browser = ticket.browser
  let setup = browser
    ? realtimeSetup(onHere(env), space, ticket.languages)
    : setupOf(onHere(env), space, ticket.languages)
  let speech = setup && await speechOf(env, setup.provider)
  let refused = async () => {
    return refusedSpend(await spaceNow(host.ledger(), space.eid), 'models', env)
  }
  if (browser) {
    let message = !setup || !speech
      ? 'Realtime voice is unavailable.'
      : callOf(space.eid, ticket.person)
      ? 'A voice call is already active.'
      : await refused() ?? await paused(env, setup.provider)
    if (message) {
      return paired((wire) => {
        wire.send(JSON.stringify({ error: message }))
        wire.close(1000)
      })
    }
  }

  return await openCall(host, operator, space, ticket, armed, {
    seen,
    setup,
    speech,
    browser: browser ? refused : undefined,
  })
}

let openCall = async (
  host: CallsHost,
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
    : await lineOf(host, ticket)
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
  let hears = setup.talks
    ? speech
    : await speechOf(await host.keyed(), setup.hears) ?? speech
  return paired(async (wire) => {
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
    let c = await calling(host, operator, space, ticket, armed, {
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
            await countedSpend(
              host.ledger().write,
              space,
              heard,
              0,
              new Date(),
              'voice',
            )
            let error = await browser()
            if (!error || !callOf(space.eid, ticket.person)) return
            if (callOf(space.eid, ticket.person)?.id != ticket.call) return
            send({ error })
            wire.close(1000)
          },
        }
        : {},
    })
    // The wire's events come from the runtime after the call's request was
    // answered: each runs, and reports, in the call's invocation.
    let stream = { wire: tied(wire, CALL), line }
    let say = saying(
      host,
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
  host: CallsHost,
  operator: Operator,
  space: Space,
  person: string,
  request: Request,
  armed: () => Promise<void> | undefined,
): Promise<Response> => {
  let asked = new URL(request.url).searchParams
  let app = asked.get('app') ?? ''
  let answer = await answering(host, operator, space, {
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
  host: CallsHost,
  space: Space,
  g: Parameters<typeof settled>[0],
  format: Line['format'],
  first: ReturnType<typeof setupOf>,
  person?: string,
): (text: string, signal?: AbortSignal) => Promise<Spoken['body']> =>
async (text, signal) => {
  let env = await host.keyed()
  let now = setupOf(onHere(env), {
    ...await settled(g, bases(host.meta()), space),
    voice_model: first.model,
  })
  let setup = isOn(env, now.provider) ? now : first
  return (await host.speaking(space, text, {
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
  host: CallsHost,
  request: { space: string; person: string; via?: string; call?: string },
  text: string,
  texted: () => Promise<{ id?: string }>,
): Promise<{ id?: string }> => {
  let call = callOf(request.space, request.person)
  let on = call && (!request.call || call.id == request.call) ? call : undefined
  if (on && !on.unproven) {
    on.answered(text)
    return {}
  }
  // A voice room's answer, once the room was let go, is kept in its
  // conversation: nobody there agreed to texts.
  if (
    request.via == BROWSER_VOICE || host.chat.platforms.has(request.via ?? '')
  ) {
    return {}
  }
  try {
    let agreed = await host.directory().texting(request.person)
    let sent = agreed ? await texted() : {}
    on?.answered(agreed ? APART.texted : APART.kept)
    return sent
  } catch (error) {
    on?.answered(APART.unsent)
    throw error
  }
}
