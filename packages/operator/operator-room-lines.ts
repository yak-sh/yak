// A conversation's chat rooms as its page draws them, from the rows the store
// keeps of each.
import type { Bundle } from '@yaks/graph'
import { line } from '@yaks/query'
import type { Room } from './operator-draw.ts'
import { comp, type Platforms, type Store } from './operator-room-reads.ts'
import { rowsAt, SAID } from './operator-rooms.ts'

/**
 * The room name for each entry's channel mark, and the room's conversation
 * for the fold drawn at its newest entry (operator-draw.ts `Room`).
 */
export let roomsBy = async (
  platforms: Platforms,
  { g }: Store,
  entries: Bundle[],
): Promise<
  { rooms: Record<string, Room>; roomNames: Record<string, string> }
> => {
  let chat = entries.filter((b) =>
    platforms.has(String(comp(b, 'channel').name)) && comp(b, 'intake').item
  )
  if (!chat.length) return { rooms: {}, roomNames: {} }
  let items = await rowsAt(
    g,
    chat.map((b) => String(comp(b, 'intake').item)),
    ['chat_message'],
  )
  let newest = new Map<string, string>()
  let from = new Map<string, string>()
  chat.forEach((b, i) => {
    let room = comp(items[i], 'chat_message').room
    if (!room) return
    newest.set(String(room), b.entity.eid)
    from.set(b.entity.eid, String(room))
  })
  let read = await Promise.all(
    [...newest.keys()].map(async (eid) =>
      [eid, await roomOf(platforms, g, eid)] as const
    ),
  )
  let byRoom = new Map(read)
  let rooms: Record<string, Room> = {}
  for (let [eid, entry] of newest) {
    let room = byRoom.get(eid)
    if (room) rooms[entry] = room
  }
  let roomNames: Record<string, string> = {}
  for (let [entry, room] of from) {
    let name = byRoom.get(room)?.name
    if (name) roomNames[entry] = name
  }
  return { rooms, roomNames }
}

// A room as its line draws it, from the rows the store keeps of it.
let roomOf = async (
  platforms: Platforms,
  g: Store['g'],
  eid: string,
): Promise<Room | undefined> => {
  let [held] = await g.get([eid], ['chat_room'])
  let c = comp(held ?? undefined, 'chat_room')
  let platform = platforms.get(String(c.via))
  if (!platform) return
  let [heard, answers] = await Promise.all([
    g.read(
      line`.chat_message.room=${eid}&.order=-chat_message.at&.limit=${SAID}&*`,
    ),
    g.read(
      line`.chat_message.via=${platform.name}&.deliver.to=${eid}&.delivered&.order=-delivered.at&.limit=${SAID}&*`,
    ),
  ])
  let authors = [
    ...new Set(heard.map((b) => String(comp(b, 'chat_message').author))),
  ]
  let names = new Map(
    (await rowsAt(g, authors, ['chat_account'])).map((b, i) => [
      authors[i],
      String(comp(b, 'chat_account').name ?? 'someone'),
    ]),
  )
  let body = (b: Bundle) => String(comp(b, 'doc').body ?? '')
  let said = [
    ...heard.map((b) => ({
      who: names.get(String(comp(b, 'chat_message').author)) ?? 'someone',
      body: body(b),
      at: String(comp(b, 'chat_message').at ?? ''),
    })),
    // A private one is drawn as the room saw it, its words its reader's.
    ...answers.map((b) => ({
      who: '',
      body: b.chat_private ? 'Something for one person here alone.' : body(b),
      at: String(comp(b, 'delivered').at ?? ''),
      ours: true,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at))
  return {
    eid,
    platform: platform.title,
    ...c.name
      ? { name: String(c.name) }
      : c.server
      ? {}
      : { name: 'direct messages' },
    said: said.slice(-SAID),
    ...said.length > SAID || heard.length == SAID || answers.length == SAID
      ? { more: true }
      : {},
  }
}
