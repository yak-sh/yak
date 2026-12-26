// Where a space is reached on each chat platform, as its settings and pages
// show it: the servers its connections serve, their rooms, and the room heard
// in full.
import { line } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import { botKept, keptOn } from './bots.ts'
import type { ChatHost, ChatIntegration, Connected } from './host.ts'
import { type Platform, type Room, roomEid } from './mod.ts'
import {
  calling,
  comp,
  CONNECTION,
  HEARS,
  heldBy,
  SERVES,
  serves,
} from './speaking.ts'

/** A platform a space may be added to, or is on ({@link offers}). */
export type Offer = {
  platform: Platform
  bot: ChatIntegration
  user?: ChatIntegration
  kept: boolean
  servers: Server[]
}

/** What a space's Operator settings offer for each platform whose bot
 * the host keeps, or that a bot the space brought is on: the integration that
 * adds the host's bot, and the one a person links their account there with,
 * known from this build's seeds; whether the host keeps its bot, without which
 * there is nothing to add; and each of the space's connections there, with the
 * rooms it may hear in full ({@link servers}). */
export let offers = async (
  host: ChatHost,
  space: string,
  rows?: Connected[],
): Promise<Offer[]> => {
  let { chatRows, seeds } = await host.connections()
  let all = seeds()
  let [connections, each] = await Promise.all([
    rows ?? chatRows(space),
    Promise.all(
      [...host.platforms.values()].map(async (platform) => ({
        platform,
        bot: all.find((i) => i.chat == platform.name && !host.keyed(i))!,
        user: all.find((i) => i.name == platform.user),
        kept: await keptOn(host, platform),
      })),
    ),
  ])
  return await Promise.all(
    each.filter((o) => o.bot).map(async (o) => ({
      ...o,
      servers: await servers(host, o.platform, connections),
    })),
  ).then((all) => all.filter((o) => o.kept || o.servers.length))
}

/** A chat connection of a space, as its Operator settings show it: the
 * connection, the rooms people write in on the servers it serves
 * ({@link serves}), by their eids here (@yaks/chat `roomEid`), or none
 * where the platform would not list them now, whether its bot is no longer
 * in a server it serves (`away`, kicked or never added), the one its
 * Operator hears in full (`chat_hears`), and whether it is a bot the space
 * brought. */
export type Server = {
  connection: string
  rooms?: (Room & { eid: string })[] | null
  title?: string
  away?: boolean
  hears?: string
  own?: boolean
}

// The connections `space` holds on `platform`, the host's own bot's and
// those of bots it brought, where the platform lists their rooms.
let servers = async (
  host: ChatHost,
  platform: Platform,
  connections: Connected[],
): Promise<Server[]> => {
  let { rooms } = platform
  let { botFrom } = await host.connections()
  return await Promise.all(
    connections.filter(({ integration }) => integration.chat == platform.name)
      .sort((a, b) =>
        Number(host.keyed(a.integration)) - Number(host.keyed(b.integration))
      )
      .map(async ({ row: c, integration }) => {
        if (!rooms) {
          let title = comp(c, CONNECTION).title
          return {
            connection: c.entity.eid,
            ...typeof title == 'string' ? { title } : {},
          }
        }
        let token = await botFrom(c, integration)
        let ids = serves(c)
        // A server the bot is not in lists nothing: it was removed there,
        // and is added again from here.
        let each = token && ids.length
          ? await Promise.all(ids.map((id) => rooms(token, id)))
            .catch((e) => {
              host.caught(e, { request: `${platform.name} rooms` })
              return null
            })
          : null
        let away = !ids.length || !!each?.every((r) => r == null)
        let listed = each && !away ? each.flatMap((r) => r ?? []) : null
        let hears = comp(c, HEARS).room
        return {
          connection: c.entity.eid,
          rooms: listed?.map((r) => ({
            ...r,
            eid: roomEid(platform.name, r.id),
          })) ?? null,
          ...away ? { away } : {},
          ...hears ? { hears: String(hears) } : {},
          ...host.keyed(integration) ? { own: true } : {},
        }
      }),
  )
}

/** Where a space's Operator is reached on a chat platform, as its page
 * shows it: a server one of its connections serves
 * ({@link serves}), by the name kept on the connection (`chat_serves{names}`),
 * the room it hears in full there (`chat_hears`), if that room is in it, and
 * the address that opens them. */
export type Place = {
  platform: string
  /** where its integration's logo is drawn from (@yaks/platform/routes
   * `integrationLogo`), for @yaks/ui `Logo` */
  logo?: string
  server?: string
  room?: string
  href: string
}

/** A platform the host keeps a bot on that a space has not added it to yet:
 * `integration` adds it, still in its service's testing mode where
 * `testing`. */
export type Unset = {
  platform: string
  integration: string
  /** where its logo is drawn from, as a {@link Place}'s */
  logo?: string
  testing?: boolean
}

// An integration's logo, where it has one.
let marked = (i: ChatIntegration, host: ChatHost) => {
  let logo = host.pages.logo(i)
  return logo ? { logo } : {}
}

/** Every place a space's Operator is reached on a chat platform, read from
 * its chat `connections` alone, and the platforms where it is not yet
 * ({@link Place}, {@link Unset}). Nothing here asks a platform: a server
 * whose name was never kept is shown unnamed. */
export let reached = async (
  host: ChatHost,
  connections: Connected[],
): Promise<{ places: Place[]; unset: Unset[] }> => {
  let { seeds } = await host.connections()
  let each = await Promise.all([...host.platforms.values()].map(async (p) => {
    let theirs = connections.filter(({ integration }) =>
      integration.chat == p.name
    )
    if (!theirs.length) {
      let bot = seeds().find((i) => i.chat == p.name && !host.keyed(i))
      return bot && await botKept(host, p)
        ? {
          places: [],
          unset: [{
            platform: p.title,
            integration: bot.name,
            ...marked(bot, host),
            ...bot.testing ? { testing: true } : {},
          }],
        }
        : { places: [], unset: [] }
    }
    let { link } = p
    if (!link) return { places: [], unset: [] }
    let places = theirs.flatMap(({ row, integration }) => {
      let names = comp(row, SERVES).names as Record<string, string> | undefined
      let hears = comp(row, HEARS)
      return serves(row).map((server): Place => {
        let name = names?.[server] ??
          comp(row, CONNECTION).title as string | undefined
        let room = hears.server == server && hears.id ? hears : undefined
        return {
          platform: p.title,
          ...marked(integration, host),
          ...name ? { server: name } : {},
          ...room?.name ? { room: String(room.name) } : {},
          href: link(server, room ? String(room.id) : undefined),
        }
      })
    })
    return { places, unset: [] }
  }))
  return {
    places: each.flatMap((e) => e.places),
    unset: each.flatMap((e) => e.unset),
  }
}

/** Choose the room of `connection`'s server whose every message the space's
 * Operator hears (`chat_hears`), by its id on the platform; none hears only
 * what is said to the bot. What the Operator's settings save, written
 * by the host's `apply`; a connection the space does not hold is refused. */
export let choose = async (
  host: ChatHost,
  space: string,
  connection: string,
  room: string | null,
): Promise<void> => {
  let { installed } = await host.connections()
  let [c] = await host.read(line`.entity.eid=${connection}&.${CONNECTION}&*`)
  let { owner, integration } = comp(c, CONNECTION)
  let via = (await installed())
    .find((i) => i.name == integration)?.chat
  if (owner != space || !via) {
    throw refuse('missing', 'This space holds no such chat connection.')
  }
  await host.apply([{
    entity: { eid: connection },
    [HEARS]: room ? await heard(host, via, connection, room) : null,
  }])
}

// What `chat_hears` keeps of `room`, which `connection` serves on `via`:
// its eid and id, and the server it is in and its name as the platform says
// them now, so the Operator's page links and names it without asking. Where
// the platform cannot say now, that is reported and the room is heard all
// the same, unnamed.
let heard = async (
  host: ChatHost,
  via: string,
  connection: string,
  room: string,
) => {
  let p = host.platforms.get(via)!
  let at = await heldBy(host, p, { connection, room })
    .then(async ({ token, server }) => ({
      server,
      name: (await p.rooms?.(token, server, calling(host)))?.find((r) =>
        r.id == room
      )?.name,
    }))
    .catch((e) => {
      host.caught(e, { request: `${via} room`, connection })
      return { server: null, name: null }
    })
  return {
    room: roomEid(via, room),
    id: room,
    server: at.server,
    name: at.name ?? null,
  }
}
