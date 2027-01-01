// A chat room read back by the bot that heard it (@yaks/chat/reads), only in a
// server its connection serves: its messages are kept as @yaks/chat's rows, as
// heard messages are, and told a line each, marked with whose thread it is.
import type { Bundle, Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import {
  type Basics,
  kept,
  messageEid,
  notice,
  type Page,
  type Platform,
  recounted,
  roomEid,
  type Said,
} from '@yaks/chat'
import type { ChatHost } from '@yaks/chat/host'
import { basicsOf, message, recent, roomName } from '@yaks/chat/reads'
import { caught } from '@yaks/workerd/defects'
import { namesOf, rowsAt, takenBy, type Where } from './operator-rooms.ts'
import type { OperatorStore } from './operator-store.ts'

/** The chat platforms a host answers on, by name. */
export type Platforms = Map<string, Platform>

export type Store = Pick<OperatorStore, 'g'>

type Held = Where & { connection: string }

/** How the Operator reads a room back through the bot that heard it: its
 * messages said before a page's `before`, oldest first, one message alone,
 * what anyone there sees with `people` talking, and the room's name. Each
 * reads only in a server the bot's connection serves. */
export type Reader = {
  recent: (at: Where, page: Page) => Promise<Said[]>
  message: (at: Where, id: string) => Promise<Said | undefined>
  basics: (at: Held, people: string[]) => Promise<Basics | undefined>
  name: (at: Held) => Promise<string | undefined>
}

/** A room read by its connection's bot, through the platform's API (@yaks/chat/reads
 * `recent`, `message`, `basicsOf`, `roomName`). */
export let readerOf = (host: ChatHost): Reader => ({
  recent: (at, page) => recent(host, at.via, at, page),
  message: (at, id) => message(host, at.via, at, id),
  basics: (at, people) => basicsOf(host, at.via, at, people),
  name: (at) => roomName(host, at.via, at),
})

export let comp = (b: { [k: string]: unknown } | undefined, name: string) =>
  (b?.[name] ?? {}) as Comp

/** Who wrote each of a room's messages on `via`, by their account's id
 * there, as the Operator reads a speaker (operator-writers.ts
 * `speakersOf`). */
export type Speakers = (
  via: string,
  authors: Said['author'][],
) => Promise<Map<string, string>>

// The messages' lines, each naming its speaker where `speakers` is given,
// and marked with the thread it belongs to (`marksOf`).
export let told = async (
  store: Store,
  said: Said[],
  mine: Set<string>,
  at: { via: string; speakers?: Speakers; person?: string },
): Promise<string> => {
  let [names, marks] = await Promise.all([
    at.speakers?.(
      at.via,
      said.filter((s) => !mine.has(s.id)).map((s) => s.author),
    ),
    marksOf(store, at.via, said, mine, at.person),
  ])
  return recounted(said, mine, names, marks)
}

/** Where words were said in a room, and the person whose turn reads them:
 * their thread is "this thread" (`marksOf`). */
export type Heard = Omit<Where, 'room' | 'server'> & {
  read: Reader
  speakers?: Speakers
  person?: string
}

/**
 * The marks of a room's messages, read back on `via`: for each message a
 * conversation took, and each answer of the Operator's to one (`mine`, by
 * the message it replies to), whose thread it is: "this thread" for
 * `person`, the one the turn is for, else "Theo's thread". A message nobody's
 * conversation took is the room's own talk, and has none (T-2356).
 */
export let marksOf = async (
  { g }: Store,
  via: string,
  said: Said[],
  mine: Set<string>,
  person?: string,
): Promise<Map<string, string>> => {
  let of = (s: Said) => mine.has(s.id) ? s.reply_to : s.id
  let ids = [...new Set(said.map(of).filter((id): id is string => !!id))]
  if (!ids.length) return new Map()
  let eids = ids.map((id) => messageEid(via, id))
  let [taken, rows] = await Promise.all([
    takenBy(g, eids),
    rowsAt(g, eids, ['chat_message']),
  ])
  let names = await namesOf(
    g,
    rows.map((b) => String(comp(b ?? undefined, 'chat_message').author ?? '')),
  )
  let thread = new Map(ids.flatMap((id, i) => {
    let t = taken.get(eids[i])
    if (!t) return []
    let name = names.get(
      String(comp(rows[i], 'chat_message').author ?? ''),
    )
    return [
      [
        id,
        t.person == person ? 'this thread' : `${name ?? 'someone'}'s thread`,
      ] as const,
    ]
  }))
  return new Map(said.flatMap((s) => {
    let mark = thread.get(of(s) ?? '')
    return mark ? [[s.id, mark] as const] : []
  }))
}

// The platform's ids for the Operator's answers posted in a room, newest
// first.
let answered = async ({ g }: Store, via: string, room: string) =>
  (await g.read(
    line`.chat_message.via=${via}&.deliver.to=${
      roomEid(via, room)
    }&.delivered&.order=-delivered.at&.limit=100&.fields=chat_message.message_id`,
  )).map((b) => String(comp(b, 'chat_message').message_id ?? ''))
    .filter(Boolean)

// A room's messages said before `page.before`, kept in the store but for
// the Operator's own answers, which it holds already; and which of them are
// its own.
export let readBack = async (
  read: Reader,
  store: Store,
  at: Where,
  page: Page,
): Promise<{ said: Said[]; mine: string[] }> => {
  let [said, mine] = await Promise.all([
    read.recent(at, page),
    answered(store, at.via, at.room),
  ])
  let rows = said.filter((s) => !mine.includes(s.id))
    .flatMap((s) => kept(at.via, s, at.connection))
  if (rows.length) await store.g.apply(rows, { trusted: true })
  return { said, mine }
}

// Message `id` of a room as the store keeps it, heard or the Operator's own
// answer (`mine`); none where it keeps no such message.
export let keptAs = async (
  { g }: Store,
  via: string,
  room: string,
  id: string,
): Promise<{ said: Said; mine: boolean } | undefined> => {
  let [b] = await g.read(
    line`.chat_message.via=${via}&.chat_message.message_id=${id}&.limit=1&*`,
  )
  if (!b) return
  let m = comp(b, 'chat_message')
  let deliveredTo = comp(b, 'deliver').to
  if ((m.room ?? deliveredTo) != roomEid(via, room)) return
  let [author] = m.author
    ? await g.get([String(m.author)], ['chat_account'])
    : []
  let a = comp(author ?? undefined, 'chat_account')
  let said: Said = {
    id,
    room,
    author: { id: String(a.id ?? ''), name: String(a.name ?? 'someone') },
    text: b.chat_private
      ? notice(b.entity.eid, String(comp(b, 'chat_private').to)).text
      : String(comp(b, 'doc').body ?? ''),
    at: String(m.at ?? comp(b, 'delivered').at ?? ''),
    ...m.reply_to ? { reply_to: String(m.reply_to) } : {},
    ...m.thread ? { thread: String(m.thread) } : {},
  }
  return { said, mine: !!b.deliver }
}

/** `room`, a `chat_room` row about to be kept, with the name its platform
 * calls it where the store holds none yet: read once, by the bot of
 * `connection`. A direct room has no name, and a room that could not be
 * read is kept without one, its failure reported. */
export let named = async (
  read: Reader,
  g: Store['g'],
  room: Bundle,
  connection: string,
): Promise<Bundle> => {
  let c = comp(room, 'chat_room')
  if (!c.server) return room
  let [held] = await g.get([room.entity.eid], ['chat_room'])
  if (comp(held ?? undefined, 'chat_room').name) return room
  let name = await read.name({
    via: String(c.via),
    connection,
    room: String(c.id),
    server: String(c.server),
  }).catch((error) => {
    caught(error, { request: `${c.via} room name`, connection })
    return undefined
  })
  return name ? { ...room, chat_room: { ...c, name } } : room
}
