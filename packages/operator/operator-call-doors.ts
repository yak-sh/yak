// A call to a host's own number, from its ring to the object its caller's
// Operator runs in. The provider rings the webhook its texts post to (`rang`);
// a person the host knows by that number is answered with the call's audio
// streamed both ways to `/<via>/stream` (`streamDoor`), which carries a sealed
// ticket to the space's object (operator-calls.ts `answering`). The provider
// opens the stream with nothing but that ticket, and again after a restart.
import { answerer, type Ring } from '@yaks/phone'
import type { Phone } from '@yaks/phone/plugin'
import type { Space } from '@yaks/platform/directory-types'
import { publicName } from '@yaks/identity/space-name'
import { apex } from '@yaks/platform/host'
import { opened, seal } from '@yaks/platform/seal'
import { onHere, paused } from '@yaks/serving/speech-account'
import type { Provider } from '@yaks/speech'
import { MINUTES } from '@yaks/speech/call'
import { setupOf } from '@yaks/speech/choices'
import { defect } from '@yaks/workerd/defects'
import { ringing } from './operator-call-opening.ts'
import { type Ticket, ticketed } from './operator-call-words.ts'
import type { CallsHost } from './operator-calls-host.ts'
import { carried } from './operator-kernel-marks.ts'
import { personWearing } from './operator-phoned.ts'
import { SPACE } from './operator-seat.ts'

let CALL = { request: 'operator call' }

/** What a call's ticket is sealed with. */
export let secretOf = ({ env }: Pick<CallsHost, 'env'>): string => {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return env.SESSION_SECRET
}

/** Whom a ring reaches: the person the platform knows by the number, in the
 * space they texted in or write in, their own first, while speech (through
 * `provider`, else the Operator's own) is not paused. Null hangs up on them. */
export let reached = async (
  host: CallsHost,
  ring: Pick<Ring, 'from'>,
  provider?: Provider,
): Promise<
  { person: string; space: Space; first?: string; talks: boolean } | null
> => {
  let env = await host.keyed()
  let dir = host.directory()
  let person = await dir.phoned(ring.from)
  if (!person) return null
  // What to call them is read beside the space, so the ring waits on neither.
  let [name, space] = await Promise.all([
    dir.nameAt(person),
    dir.texting(person).then((t) => host.spaceFor(person, t?.space)),
  ])
  if (!space) return null
  // The provider its voice speaks through, as its persona says.
  // A call on a provider's own line is its talking model's, whatever that says.
  let setup = provider
    ? { provider, talks: true }
    : setupOf(onHere(env), await host.settings(space, person))
  if (await paused(env, setup.provider)) return null
  return {
    person,
    space,
    first: name?.trim().split(/\s+/)[0] || undefined,
    talks: setup.talks,
  }
}

/** What a caller to a space's own number hears. */
/// greeting('Laurel Ridge Church') -> "Hello, you have reached Laurel Ridge Church. We can't take calls at this number yet. Goodbye."
/// greeting(null) -> "Hello. We can't take calls at this number yet. Goodbye."
export let greeting = (name: string | null): string =>
  `Hello${name ? `, you have reached ${name}` : ''}. ` +
  "We can't take calls at this number yet. Goodbye."

// A call a space's number takes to its Operator is answered as a text to one
// on the space is (operator-text-arrivals.ts `arrived`): the caller is the
// person wearing their number, and the call's minutes are charged to the
// space when its stream opens (operator-calls.ts `calling`).
let spaceRang = async (
  host: CallsHost,
  via: string,
  own: Phone | undefined,
  space: Space,
  ring: Ring,
): Promise<unknown> => {
  let caller = own?.caller?.()
  if (!caller) return
  let env = await host.keyed()
  let dir = host.directory()
  let person = await personWearing(dir, host.meta(), ring.from)
  let [name, settings] = await Promise.all([
    dir.nameAt(person),
    host.settings(space, person),
  ])
  let { provider, talks } = setupOf(onHere(env), settings)
  if (await paused(env, provider)) return await caller.reject(ring.id)
  let ticket: Ticket = {
    space: space.eid,
    person,
    call: ring.id,
    from: ring.from,
    to: ring.to,
    via,
    at: Date.now(),
    first: name?.trim().split(/\s+/)[0] || undefined,
    ...ring.attested ? { attested: true } : {},
  }
  let sealed = await seal(
    'call',
    talks ? ticket : await ringing(host, ticket),
    secretOf(host),
  )
  await caller.answer(
    ring.id,
    `wss://${apex(host.env)}/${via}/stream?call=${encodeURIComponent(sealed)}`,
  )
}

/**
 * A call rang on `via`'s webhook. One to the platform's number from someone
 * it reaches is answered with its audio streamed to `/<via>/stream`; one from
 * anybody else is rejected. One to a number a space holds goes where its
 * calls are pointed (@yaks/phone `answerer`): to that space's Operator,
 * whoever the number texts for, or to the space's public name in one plain
 * greeting and a hang-up, where nothing rings and nothing is recorded. A call
 * to any other number is left to ring.
 */
export let rang = async (
  host: CallsHost,
  via: string,
  ring: Ring,
): Promise<unknown> => {
  let held = await host.directory().heldLine(ring.to)
  if (held?.line.trashed || held?.space.trashed) {
    let phone = await host.phoneAt({ via })
    return await phone?.caller?.().reject(ring.id)
  }
  let phone = await host.phoneAt()
  if (held && !await host.platformAt(ring.to, phone)) {
    let own = await host.phoneAt({ via })
    let worn = !held.line.calls &&
      !!await host.directory().textSpace(ring.to)
    if (answerer(held.line, worn) == 'operator') {
      return await spaceRang(host, via, own, held.space, ring)
    }
    let name = await publicName(host.directory(), held.space)
    return await own?.caller?.().greet(ring.id, greeting(name))
  }
  let options = phone?.transport()
  if (options?.via != via || !phone?.caller) return
  // A number it is retiring still answers, as it does a text.
  if (!options.number || !await host.platformAt(ring.to, phone)) return
  let caller = phone.caller()
  let who = await reached(host, ring)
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
  let sealed = await seal(
    'call',
    who.talks ? ticket : await ringing(host, ticket),
    secretOf(host),
  )
  await caller.answer(
    ring.id,
    `wss://${apex(host.env)}/${via}/stream?call=${encodeURIComponent(sealed)}`,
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
export let streamDoor = async (
  req: Request,
  host: CallsHost,
  now: number = Date.now(),
): Promise<Response> => {
  if ((req.headers.get('upgrade') ?? '').toLowerCase() != 'websocket') {
    return new Response('This is a WebSocket endpoint.', { status: 426 })
  }
  let sealed = new URL(req.url).searchParams.get('call') ?? ''
  let ticket = await opened<Ticket>('call', sealed, secretOf(host))
  let refused = !ticket
    ? 'its ticket was not sealed here'
    : now - ticket.at > ((ticket.minutes ?? MINUTES) + 1) * 60_000
    ? `its ticket is ${Math.round((now - ticket.at) / 1000)} s old`
    : undefined
  if (!ticket || refused) {
    defect(new Error(`A call's stream was refused: ${refused}`), CALL)
    return new Response(null, { status: 404 })
  }
  return host.builder(ticket.space)(() => {
    let out = carried('http://builder/operator/call', req)
    out.headers.set(SPACE, ticket.space)
    out.headers.set('x-yak-kernel', '1')
    out.headers.set('x-yak-person', ticket.person)
    out.headers.set('x-yak-call', ticketed(ticket))
    return out
  })
}
