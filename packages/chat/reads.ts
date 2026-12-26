// What a bot reads of a room for whoever it speaks for: messages said there,
// one message, the room's name, what anyone in it sees, and one GET of the
// platform's API. Each read stays in the servers its connection serves.
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import { client } from './client.ts'
import type { ChatHost } from './host.ts'
import {
  type Basics,
  type Page,
  type Platform,
  reading,
  type Said,
  within,
} from './mod.ts'
import { calling, CONNECTION, heldBy, serves, speaker } from './speaking.ts'

/**
 * The messages of `at.room` said before `page.before`, oldest first. The
 * Operator can read a room in a server its connection serves, or its own
 * conversation's DMs through the platform bot.
 */
export let recent = async (
  host: ChatHost,
  via: string,
  at: { connection?: string; room: string; server?: string },
  page: Page,
): Promise<Said[]> => {
  let p = host.platforms.get(via)
  if (!p?.recent) return []
  let { token, server } = await roomSpeaker(host, p, at)
  return (await p.recent(token, at.room, page, calling(host))).map((s) => ({
    ...s,
    server,
  }))
}

/** The message `id` of `at.room`, as {@link recent} reads it. */
export let message = async (
  host: ChatHost,
  via: string,
  at: { connection?: string; room: string; server?: string },
  id: string,
): Promise<Said | undefined> => {
  let p = host.platforms.get(via)
  if (!p?.message) return
  let { token, server } = await roomSpeaker(host, p, at)
  return { ...await p.message(token, at.room, id, calling(host)), server }
}

/**
 * What room `at.room` is called, as its connection's bot reads the rooms of
 * its server, only in a server that connection serves, as {@link recent}
 * reads it; none where the platform lists no rooms or this one is not among
 * them.
 */
export let roomName = async (
  host: ChatHost,
  via: string,
  at: { connection: string; room: string; server?: string },
): Promise<string | undefined> => {
  let p = host.platforms.get(via)
  if (!p?.rooms) return
  let { token, server } = await heldBy(host, p, at)
  return (await p.rooms(token, server, calling(host)))?.find((r) =>
    r.id == at.room
  )?.name
}

/** What a person in `at.room` sees without asking, as its connection's
 * bot reads it ({@link Platform.basics}), with each of `people` by their id
 * there: only in a server that connection serves, as {@link recent} reads;
 * none where the platform tells none. */
export let basicsOf = async (
  host: ChatHost,
  via: string,
  at: { connection: string; room: string; server?: string },
  people: string[],
): Promise<Basics | undefined> => {
  let p = host.platforms.get(via)
  if (!p?.basics) return
  let { token } = await heldBy(host, p, at)
  return await p.basics(token, at.room, people, calling(host))
}

/** What a read through a platform's API answered: its status and body. */
export type Answered = { status: number; body: string }

/**
 * GET `path` of `via`'s API as the bot of `at.connection`
 * ({@link Platform.api}): a path one of its reads names, with any query, in
 * a server that connection serves; a room only where the reader was in it
 * (`at.rooms`, the platform's ids) or every member of its server sees it
 * ({@link Platform.open}). Anything else is refused, saying why, before the
 * platform is asked.
 */
export let apiRead = async (
  host: ChatHost,
  via: string,
  at: { connection: string; rooms: string[] },
  path: string,
): Promise<Answered> => {
  let p = host.platforms.get(via)
  let api = p?.api
  if (!p || !api) {
    throw new CallError('missing', `${p?.title ?? via} gives no API to read.`)
  }
  let base = new URL(api.base)
  let url = new URL(
    /^https?:/.test(path)
      ? path
      : base.href + (path.startsWith('/') ? '' : '/') + path,
  )
  let rest = url.pathname.slice(base.pathname.length)
  let ids =
    url.origin == base.origin && url.pathname.startsWith(base.pathname + '/')
      ? reading(api, rest)
      : undefined
  if (!ids) {
    throw new CallError(
      'arguments',
      `${p.title}'s API reads only ${api.reads.join(', ')}, under ${api.base}.`,
    )
  }
  let [c] = await host.read(line`.entity.eid=${at.connection}&.${CONNECTION}&*`)
  let held = host.holds(c) ? serves(c) : []
  if (!held.length) {
    throw new CallError(
      'access',
      `No ${p.title} server is connected for this space now.`,
    )
  }
  let token = await speaker(host, p, at.connection)
  if (ids.server && !held.includes(ids.server)) {
    throw new CallError(
      'access',
      `Server ${ids.server} is not one this space's ${p.title} bot serves.`,
    )
  }
  if (ids.room) {
    let room = ids.room
    await within(
      { connection: at.connection, room },
      held,
      () =>
        p.server
          ? p.server(token, room, calling(host))
          : Promise.resolve(undefined),
    ).catch(
      () => {
        throw new CallError(
          'access',
          `Room ${room} is not in a server this space's ${p.title} bot serves.`,
        )
      },
    )
    if (
      !at.rooms.includes(room) && !await p.open?.(token, room, calling(host))
    ) {
      throw new CallError(
        'access',
        `Room ${room} is one only some members see, and nobody talking to you was in it.`,
      )
    }
  }
  let { base: root, scheme } = api
  return await client({ service: p.name, base: root, scheme })
    .read(token, rest + url.search, calling(host))
}

// The bot speaking in a room the Operator was addressed in.
let roomSpeaker = async (
  host: ChatHost,
  p: Platform,
  at: { connection?: string; room: string; server?: string },
) => {
  if (at.connection) {
    return heldBy(host, p, { ...at, connection: at.connection })
  }
  if (at.server) throw new Error('A server room needs its chat connection')
  return { token: await speaker(host, p), server: undefined }
}
