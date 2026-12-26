// `api_call` on a chat platform: one GET of its API as the bot of a room the
// Operator was addressed in (@yaks/chat/reads `apiRead`).
import type { ChatHost } from '@yaks/chat/host'
import { apiRead } from '@yaks/chat/reads'
import { line } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { comp, type Platforms, type Store } from './operator-room-reads.ts'
import { roomAt, roomsOf } from './operator-rooms.ts'

/** How many characters of a platform's answer `api_call` gives, at most. */
export let MOST = 40_000

// Discord's codes for a bot refused a permission or a room (topics/
// opcodes-and-status-codes, "JSON Error Codes"), which a server that added
// the bot before it asked for more is answered with.
let LACKS = new Set([50001, 50013])

// What a bot refused for want of a permission is told to do: add it again
// from the space's connections page, which asks for every permission now.
let lacking = async (
  host: ChatHost,
  space: { eid: string },
  connection: string,
  body: string,
) => {
  let code: unknown
  try {
    code = JSON.parse(body).code
  } catch { /* not JSON */ }
  if (!LACKS.has(Number(code))) return ''
  let [c] = await host.read(line`.entity.eid=${connection}&.connection&*`)
  let name = comp(c, 'connection').integration
  let i = (await (await host.connections()).installed())
    .find((i) => i.name == name)
  return i
    ? `\n\nThe bot lacks a permission here. A server that added it before it asked for this one keeps what it was given then; adding it again at ${await host
      .pages.adding(
        space.eid,
        i,
      )} gives it everything it asks for now. Say so to whoever asked, with that link.`
    : ''
}

/** What each chat platform among `vias` lets `api_call` read, a line each:
 * its API's address and the paths it reads. */
export let roomApis = (platforms: Platforms, vias: string[]): string[] =>
  [...new Set(vias)].flatMap((v) => {
    let p = platforms.get(v)
    return p?.api
      ? [`${p.title} (${v}): ${p.api.base}, reading ${p.api.reads.join(', ')}`]
      : []
  })

/**
 * `api_call` on a chat platform (operator-integrations.ts): anything a
 * member of a room the Operator was addressed in could read there, by one
 * GET of the platform's API as the room's bot (@yaks/chat/reads
 * `apiRead`): the server, its icon, rooms, roles, members, pins, threads,
 * reactions, a message. Scoped to the servers the bot serves for this space;
 * the answer is other people's words, so the turn holds it as heard. Writes
 * stay with the answer itself.
 */
export let roomApi = async (
  host: ChatHost,
  store: Store,
  space: { eid: string },
  session: string | undefined,
  args: { path?: unknown; room?: unknown; method?: unknown },
): Promise<{ text: string; with: { heard: Record<string, never> } }> => {
  let method = String(args.method ?? 'GET').toUpperCase()
  if (method != 'GET') {
    throw refuse(
      'arguments',
      refusalWords(
        'A chat platform is only read here, with GET. Write in a room with ',
        commandRef('chat_send'),
        '.',
      ),
    )
  }
  let rooms = session ? await roomsOf(store, host.platforms, session) : []
  let at = roomAt(rooms, args.room)
  if (!at.connection || !at.server) {
    throw refuse(
      'arguments',
      refusalWords(
        'Use ',
        commandRef('chat_read'),
        ' to read a direct message.',
      ),
    )
  }
  let { status, body } = await apiRead(host, at.via, {
    connection: at.connection,
    rooms: rooms.filter((r) => r.connection == at.connection).map((r) =>
      r.room
    ),
  }, String(args.path ?? ''))
  let cut = body.length > MOST
    ? `${
      body.slice(0, MOST)
    }\n\n(cut at ${MOST} of ${body.length} characters: ask for less, with a limit)`
    : body
  return {
    text: `${status}\n${cut}${
      status == 403 ? await lacking(host, space, at.connection, body) : ''
    }`,
    with: { heard: {} },
  }
}
