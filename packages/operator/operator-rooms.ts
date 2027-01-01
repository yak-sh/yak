// The chat rooms an Operator's conversations were spoken to in, read from its
// store: which it may read back and write in, and whether one is private.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { topOf } from '@yaks/session'
import { refuse } from '@yaks/tools/arguments'
import { inputOf } from '@yaks/session/intake'
import { workingFrom, WORKS } from './operator-working.ts'
import type { OperatorStore } from './operator-store.ts'

type Store = Pick<OperatorStore, 'g'>

/** The chat platforms the host hears, by name. */
export type Vias = Pick<ReadonlyMap<string, unknown>, 'keys'>

/** A room on its platform, and the connection whose bot heard it. */
export type Where = {
  via: string
  connection?: string
  room: string
  server?: string
}

/** A room words were heard in: its row, the newest message heard there, and
 * whether only the space's own people talk in it. */
export type Heard = Where & { eid: string; message: string; private?: boolean }

let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp

/** The rows of `eids` in their order, each holding `comps`, and none where
 * the graph holds no such entity: its `get` leaves those out. */
export let rowsAt = async (
  g: Pick<Graph, 'get'>,
  eids: string[],
  comps: string[],
): Promise<(Bundle | undefined)[]> => {
  let found = new Map((await g.get(eids, comps)).map((b) => [b.entity.eid, b]))
  return eids.map((eid) => found.get(eid))
}

/** The rooms words said to the Operator in the conversation `session` is
 * of, a fork's being its top's, newest first: the only ones its `chat_read`
 * reads. Every step of a turn asks, and the words that came by a chat
 * platform are few: @yaks/sql seeks them on `channel.name`'s index rather
 * than walk the conversation's history. */
export let roomsOf = async (
  { g }: Store,
  vias: Vias,
  at: string,
): Promise<Heard[]> => {
  let session = await topOf(g, at)
  let entries = await g.read(
    line`.channel.name=${[
      ...vias.keys(),
    ]}&.intake.item&.entry.session=${session}&.order=-entry.seq&.limit=200&.fields=intake.item`,
  )
  return roomsIn(
    g,
    await g.get(entries.map((b) => String(comp(b, 'intake').item))),
    true,
  )
}

/** The room this input actually came from, not a room visited earlier. */
export let roomOfInput = async (
  { g }: Store,
  vias: Vias,
  input: Bundle,
): Promise<Heard | undefined> => {
  let via = String(comp(input, 'channel').name ?? '')
  let item = comp(input, 'intake').item
  if (!item || ![...vias.keys()].includes(via)) return
  let [row] = await g.get([String(item)], ['chat_message', 'chat_private'])
  if (row?.chat_private || comp(row, 'chat_message').via != via) return
  let [room] = await roomsIn(g, [row], true)
  return room
}

/** Whether the room a conversation was last addressed in is private: one
 * the space says only its own people talk in (`chat_room{private}`), where
 * anyone whose role allows an act may vouch for who asked it
 * (operator-route.ts). */
export let privateIn = async (
  store: Store,
  vias: Vias,
  at: string,
): Promise<boolean> => !!(await roomsOf(store, vias, at))[0]?.private

/** The rooms of the space's chat platforms the Operator heard a message in,
 * in any conversation, newest first: where a member's own turn writes with
 * `chat_send`, as when they ask in their chat about a request said in a
 * room they were not in. */
export let spaceRooms = async ({ g }: Store): Promise<Heard[]> =>
  roomsIn(
    g,
    await g.read(
      line`.chat_message.room.chat_room.server&.chat_message.connection&.order=-chat_message.at&.limit=200&.fields=chat_message.via,chat_message.room,chat_message.connection,chat_message.message_id`,
    ),
  )

// The rooms `items`, chat messages newest first, were said in, each once with
// its newest message.
let roomsIn = async (
  g: Graph,
  items: (Bundle | null | undefined)[],
  direct = false,
): Promise<Heard[]> => {
  let rooms = new Map<string, Where & { message: string }>()
  for (let b of items) {
    let m = comp(b ?? undefined, 'chat_message')
    if (!m.room || rooms.has(String(m.room))) continue
    rooms.set(String(m.room), {
      via: String(m.via),
      ...m.connection ? { connection: String(m.connection) } : {},
      room: String(m.room),
      message: String(m.message_id),
    })
  }
  if (!rooms.size) return []
  let held = await rowsAt(g, [...rooms.keys()], ['chat_room'])
  return [...rooms.values()].flatMap((r, i) => {
    let c = comp(held[i], 'chat_room')
    return c.id &&
        (c.server ? r.connection : direct && (r.connection || c.platform_bot))
      ? [{
        ...r,
        room: String(c.id),
        eid: r.room,
        ...c.server ? { server: String(c.server) } : {},
        ...c.private ? { private: true } : {},
      }]
      : []
  })
}

/** The room `named` of `rooms`, by its eid here or the platform's id for
 * it, else the newest; refused, naming each room it could be. */
export let roomAt = <R extends { eid: string; room: string }>(
  rooms: R[],
  named?: unknown,
  place = 'in this conversation',
): R => {
  let at = named
    ? rooms.find((r) => r.eid == named || r.room == named)
    : rooms[0]
  if (at) return at
  throw refuse(
    'missing',
    rooms.length
      ? `You were not addressed in room ${named} ${place}; you were in ${
        rooms.map((r) => `${r.room} (${r.eid})`).join(', ')
      }.`
      : `Nobody addressed you in a chat room ${place}.`,
  )
}

/** How many of a room's newest messages its line holds, at most. */
export let SAID = 100

// Which conversation took each of `eids`, chat messages: the session of the
// input each became (@yaks/session/intake `inputOf`), and its person.
export let takenBy = async (
  g: Graph,
  eids: string[],
): Promise<Map<string, { session: string; person: string }>> => {
  let inputs = await rowsAt(g, eids.map(inputOf), ['entry'])
  let sessions = [
    ...new Set(
      inputs.flatMap((b) => {
        let s = comp(b ?? undefined, 'entry').session
        return s ? [String(s)] : []
      }),
    ),
  ]
  let rows = await rowsAt(g, sessions, WORKS)
  let person = new Map(
    sessions.map((
      s,
      i,
    ) => [
      s,
      workingFrom(rows[i])?.person ?? '',
    ]),
  )
  return new Map(eids.flatMap((eid, i) => {
    let session = comp(inputs[i], 'entry').session
    return session
      ? [[eid, {
        session: String(session),
        person: person.get(String(session))!,
      }]]
      : []
  }))
}

// The name each of `accounts` goes by on its platform.
export let namesOf = async (
  g: Graph,
  accounts: string[],
): Promise<Map<string, string>> => {
  let rows = await rowsAt(g, accounts, ['chat_account'])
  return new Map(
    accounts.map((
      a,
      i,
    ) => [
      a,
      String(comp(rows[i], 'chat_account').name ?? 'someone'),
    ]),
  )
}
