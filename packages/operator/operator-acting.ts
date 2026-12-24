// Whom a turn of an Operator session acts for, how its words came, and which
// lines of its conversation it may read.
import type { Bundle, Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import { kindOf, seqOf, topOf } from '@yaks/session'
import type { Role } from '@yaks/platform/directory-types'
import { lastAsked } from './operator-arrival.ts'
import { spaceOf, type Store } from './operator-root.ts'
import { type Came, confirmOf, type Rooms, SMS } from './operator-trust.ts'
import { type Working, workingAt } from './operator-working.ts'

/** The host's read of the role a person holds in a space. */
export type Seats = {
  role: (
    space: { eid: string },
    person: string,
  ) => Role | null | Promise<Role | null>
}

/** The newest request of a conversation, as a turn reads it. */
export type Requested = Came & {
  about?: string
  app?: string
  zone?: string
}

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** What an Operator session works with (./operator-working.ts), read again by
 * every step, in whichever wake of the object: the person whose reach it has,
 * and the space its store is. */
export type Acting = Working & { space: string; person: string }

/** What `session` works with, or undefined where it works for no one here. */
export let workingOf = async (
  store: Store,
  session: string,
): Promise<Acting | undefined> => {
  let o = await workingAt(store.g, session)
  let space = o && await spaceOf(store)
  return o?.person && space ? { ...o, person: o.person, space } : undefined
}

/** The channel a session's newest words came by. Pre-change sessions keep it
 * on their request rather than the session. */
export let channelAt = async (
  store: Store,
  session: string,
  work?: Acting,
): Promise<string> =>
  work?.channel ??
    String((await requestAt(store, session))?.request?.channel ?? '')

/** The number the links a session's privileged acts wait on are texted to
 * (./operator-trust.ts `confirmOf`): as its words were carried, or for a
 * session carried before that was kept, from its conversation's newest words. */
export let confirmAt = async (
  store: Store,
  session: string,
  rooms: Rooms,
  work?: Acting,
): Promise<string | undefined> => {
  if (work?.confirm) return work.confirm
  let channel = await channelAt(store, session, work)
  if (!SMS.has(channel) && channel != 'voice') return undefined
  let request = (await requestAt(store, session))?.request
  return confirmOf({ ...request, channel }, rooms)
}

/** The newest request of a session's conversation, and when it came. */
export let requestAt = async (
  store: Store,
  session: string,
): Promise<{ request: Requested; at: string } | undefined> => {
  let top = await topOf(store.g, session)
  let last = await lastAsked(store.g, top)
  return last && { request: last.asked as unknown as Requested, at: last.at }
}

/** Whom a step of a conversation acts for: its person, or, in a room the
 * space hears in full (chat.ts `arrived`), whose conversation is a guest's
 * standing for the room, the member who wrote its newest words, with that
 * member's tools (T-2089). A chat platform's words are kept as their writer's
 * only when their account there is linked to them; anyone else's are a
 * guest's, who holds no seat, so the room's guest acts for them. */
export let actorOf = async (
  store: Store,
  session: string,
  o: Acting,
  dir: Seats,
  rooms: Rooms,
): Promise<Acting> => {
  let [newest] = await store.g.read(
    line`.entry.session=${await topOf(
      store.g,
      session,
    )} .intake !notice .order=-entry.seq .limit=1 .fields=channel.name,created.by`,
  )
  let member = await seatedWriter(newest, o, dir, rooms)
  return member ? { ...o, person: member, administrative: undefined } : o
}

// The member whose words an input is, said in a chat or voice room by
// someone other than the conversation's person, or nothing. A voice room's
// words are said on the `voice` channel by whoever spoke last
// (operator-calls.ts `Ticket.room`): a phone call's writer is its person.
let seatedWriter = async (
  input: Bundle | undefined,
  o: Acting,
  dir: Seats,
  rooms: Rooms,
) => {
  let writer = comp(input, 'created')?.by as string | undefined
  let channel = String(comp(input, 'channel')?.name)
  if (
    !writer || writer == o.person ||
    !(rooms.has(channel) || channel == 'voice')
  ) return undefined
  return await dir.role({ eid: o.space }, writer) ? writer : undefined
}

// The role a turn's asks ran with, from their instruction scope
// (`instructionScope`): null for a turn acting for its conversation's own
// person or for no member, undefined where no ask recorded one (asks before
// the scope named the role).
let ranAs = (asks: Bundle[], o: Acting) => {
  for (let ask of asks) {
    let scope = JSON.parse(String(comp(ask, 'sending')?.scope ?? 'null'))
    if (!Array.isArray(scope) || scope.length != 2) continue
    let [person, role] = scope
    return person == o.person ? null : role ?? null
  }
}

/** The lines of a conversation a turn acting for someone with no seat in
 * the space reads (@yaks/session/react `Deps.readable`): the words said, the
 * Operator's answers, and what turns acting for no member brought in. A turn
 * a member's words began ({@link actorOf}) ran with their tools, so its
 * calls, results and other inputs are theirs, as is a summary of them,
 * whatever became of that member's seat since: a turn is decided by the role
 * its asks recorded, and by its writer's role now only where they recorded
 * none. Every line, where no member's turn ran. */
export let unseated = async (
  store: Store,
  session: string,
  o: Acting,
  dir: Seats,
  rooms: Rooms,
): Promise<((line: Bundle) => boolean) | undefined> => {
  let [inputs, asks] = await Promise.all([
    store.g.read(
      line`.entry.session=${session} .intake !notice .order=entry.seq .fields=entity.eid,entry.seq,channel.name,created.by`,
    ),
    store.g.read(
      line`.entry.session=${session} .ask .order=entry.seq .fields=entry.seq,sending.scope`,
    ),
  ])
  // Each writer's role is asked once, however often they spoke.
  let roles = new Map<string, ReturnType<Seats['role']>>()
  let once: Seats = {
    role: (space, person) => {
      let role = roles.get(person) ?? dir.role(space, person)
      roles.set(person, role)
      return role
    },
  }
  let turns = await Promise.all(inputs.map(async (input, i) => {
    let seq = seqOf(input)
    let next = inputs[i + 1] ? seqOf(inputs[i + 1]) : Infinity
    let role = ranAs(
      asks.filter((ask) => seqOf(ask) > seq && seqOf(ask) < next),
      o,
    )
    return {
      seq,
      member: role === undefined
        ? !!await seatedWriter(input, o, once, rooms)
        : !!role,
    }
  }))
  if (!turns.some((t) => t.member)) return undefined
  let said = new Set(inputs.map((input) => input.entity.eid))
  let theirs = (line: Bundle) =>
    !!turns.findLast((t) => t.seq < seqOf(line))?.member
  return (line) =>
    line.checkpoint
      ? !turns.some((t) => t.member && t.seq < seqOf(line))
      : said.has(line.entity.eid) || kindOf(line) == 'output' || !theirs(line)
}

/** Whether a conversation has begun: its row is a session. Presence is
 * counted, so its computed status is never read. */
export let conversed = async (
  { g }: Store,
  session: string,
): Promise<boolean> =>
  Number(
    (await g.rows(line`.entity.eid=${session}&.session&.count`))[0]?.n ?? 0,
  ) >
    0

/** The task a session (or the session its helper works for) carries on, or ''
 * for a person's conversation. */
export let taskOf = async (
  store: Store,
  session: string,
): Promise<string> => {
  let [link] = await store.g.read(
    line`.contains .edge.to=${await topOf(store.g, session)}`,
  )
  return String(comp(link, 'edge')?.from ?? '')
}

/** The way a request is answered: its channel, and whom it reaches by it, the
 * same for every request said in one group text, whoever in it wrote it. */
export let routeOf = (request?: Comp): string => {
  let group = request?.group as string[] | undefined
  return JSON.stringify([
    request?.channel ?? '',
    group ? [request?.address, ...group].sort().join() : request?.address ?? '',
    request?.reply_to ?? '',
    request?.via ?? '',
  ])
}
