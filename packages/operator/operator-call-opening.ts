// How a call's Operator comes to pick up in its own words. Its voice and the
// words it opens with are told the same: the role of the number called, what
// the caller holds in the space, and what was said before, as far as the call
// proves who they are. Both find their words while the phone rings, so nobody
// waits in silence for them: a talking model says them into a stream opened
// then (operator-calls.ts `readied`), and a model that writes what is spoken
// writes them here (`firstWords`).
import { BudgetError } from '@yaks/billing/meter'
import type { Space } from '@yaks/platform/directory-types'
import { defect } from '@yaks/workerd/defects'
import type { CallsHost } from './operator-calls-host.ts'
import {
  GUEST,
  opener,
  type Ticket,
  ticketed,
  UNKNOWN,
  UNPROVEN,
  vouched,
} from './operator-call-words.ts'
import { type Glance, recentText, statusText } from './operator-glance.ts'
import { type Holds, holdsIn } from './operator-phoned.ts'
import { doorOf, roleOf } from './operator-role.ts'
import type { Operator } from './operator-runtime.ts'
import { answerOf, kernelAsk } from './operator-seat.ts'

let CALL = { request: 'call opening' }

/** How long a phone rings at most while its Operator gets ready to speak, in
 * milliseconds: about one ring. The call is then answered as it is. */
export let RINGS = 5000

/** What a call tells of its caller. */
export type Caller = {
  holds: Holds
  /** the role of the number called, where it has one */
  role?: string
  /** they hold nothing here */
  guest: boolean
  /** the call may tell of their things */
  known: boolean
  /** what is answered is said on it */
  aloud: boolean
  /** the call is a conversation of its own */
  apart: boolean
}

/** Who is calling `space` with `ticket`, and the role of the number called. A
 * call goes on without a role it cannot read. */
export let callerOf = async (
  host: Pick<CallsHost, 'directory'>,
  operator: Pick<Operator, 'store'>,
  space: Space,
  ticket: Ticket,
): Promise<Caller> => {
  let proven = vouched(ticket)
  let door = ticket.browser || ticket.room
    ? undefined
    : doorOf({ channel: 'voice', reply_to: ticket.to })
  // A voice room's people are told apart as they speak, and a browser's call
  // is opened to those who may talk with the Operator.
  let [holds, role] = await Promise.all([
    ticket.room || ticket.browser
      ? 'seat' as Holds
      : holdsIn(host.directory(), space, ticket.person),
    door &&
    roleOf(operator.store.g, space.eid, door)
      .then((found) => found?.body)
      .catch((e) => {
        defect(e, { request: 'call role' })
        return undefined
      }),
  ])
  let guest = holds == 'nothing'
  return {
    holds,
    role,
    guest,
    known: proven && !guest,
    aloud: proven || guest,
    apart: guest && !proven,
  }
}

/** What a model on the call knows of its caller as it opens: what it may not
 * say, and with `recent` the time and the newest of their conversation, kept
 * from a caller nobody vouched for. With `status`, for a voice that holds no
 * status tools, also how things stand for a caller it may tell. */
export let toldOf = async (
  { guest, known, aloud, apart }: Caller,
  ticket: Ticket,
  glance: Glance,
  recent = true,
  status = false,
): Promise<string[]> =>
  await Promise.all([
    aloud ? '' : UNPROVEN,
    guest ? GUEST : '',
    apart ? UNKNOWN : '',
    vouched(ticket) && recent ? recentText(glance) : '',
    known && status
      ? statusText(glance).catch((e) => {
        defect(e, { request: 'call status' })
        return ''
      })
      : '',
  ])

/** The time zone `person` lives by, where it is known. */
export let zoneAt = async (
  host: Pick<CallsHost, 'whereabouts'>,
  person: string,
): Promise<string | undefined> => {
  let { zoneOf } = await import('@yaks/friends/located')
  return zoneOf(await host.whereabouts(), person)
}

/** The first words of the call `ticket` is for, in the Operator's own words,
 * for a model that writes what is spoken. */
export let firstWords = async (
  host: CallsHost,
  operator: Operator,
  space: Space,
  ticket: Ticket,
): Promise<string> => {
  let [caller, { ask, model }] = await Promise.all([
    callerOf(host, operator, space, ticket),
    host.quick(space, ticket.person),
  ])
  let told = await toldOf(caller, ticket, {
    store: operator.store,
    space: space.eid,
    person: ticket.person,
    dir: host.directory(),
    zone: () =>
      zoneAt(host, ticket.person).catch((e) => {
        defect(e, { request: 'call local time' })
        return undefined
      }),
  })
  let reply = await ask({
    model,
    effort: 'low',
    tokens: 400,
    signal: AbortSignal.timeout(RINGS),
    instructions: opener(
      space.operator ?? 'the Operator',
      told,
      vouched(ticket) ? ticket.first : undefined,
      caller.role,
    ),
    items: [{ kind: 'user', text: 'The phone is ringing. Pick up.' }],
    tools: [],
    web: false,
  })
  return (reply.items.find((i) => i.kind == 'assistant')?.text ?? '').trim()
}

/** The space's object readied for the call while its phone rings, for at most
 * `wait`: `ticket` with its first words where a model wrote them, and as it is
 * where a talking model says its own, or none came. The ring is answered
 * either way. */
export let ringing = async (
  host: Pick<CallsHost, 'builder'>,
  ticket: Ticket,
  wait: number = RINGS,
): Promise<Ticket> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), wait)
  })
  let words = kernelAsk(host.builder(ticket.space), ticket.space)(
    '/operator/ringing',
    {},
    { 'x-yak-person': ticket.person, 'x-yak-call': ticketed(ticket) },
  ).then(answerOf).then((said) => (said as { hello?: string }).hello)
    .catch((error) => void defect(error, CALL))
  let hello = await Promise.race([words, late])
  clearTimeout(timer)
  return hello ? { ...ticket, hello } : ticket
}

/** Why no first words came, where that is expected: the model was too slow,
 * or the space has nothing left to spend. */
export let wordless = (error: unknown): boolean =>
  error instanceof BudgetError ||
  ['TimeoutError', 'AbortError'].includes((error as Error)?.name)
