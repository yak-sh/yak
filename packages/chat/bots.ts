// The bots a host listens as: which one speaks for a connection, when each
// starts and stops, the servers it is in, the name it goes by there, and the
// voice rooms it is asked into. A connection is the host's own bot added to a
// server, or a bot a space brought, whose servers are kept on its connection.
import type { Bundle } from '@yaks/graph'
import { line } from '@yaks/query'
import type { ChatHost } from './host.ts'
import type { Platform, Seated } from './mod.ts'
import {
  calling,
  comp,
  CONNECTION,
  platformBot,
  SERVES,
  serves,
  speaker,
} from './speaking.ts'

/** A bot that listens on `via`'s socket: the host's own, or the one a space
 * brought, which its `connection` names. */
export type Bot = { via: string; connection?: string }

/** The objects listening on chat platforms' sockets (./bot-object.ts `Listening`), one
 * per bot: `platform:<name>` for the host's own, `connection:<eid>` for one
 * a space brought. */
export type Chats = {
  idFromName(name: string): unknown
  get(
    id: unknown,
  ): {
    listen(bot: Bot): Promise<unknown>
    stop(): Promise<void>
    voice(ask: VoiceAsk): Promise<string>
    voiced(server: string, account: string): Promise<string | null>
  }
}

/** What the Operator asks of its bot's voice: to join `room` of `server`,
 * streaming the room's audio to `stream`, or, with `room` null, to leave the
 * one it is in there. Joins asked by the same `message` are one join, and
 * each hears how it went. */
export type VoiceAsk = {
  server: string
  room: string | null
  stream?: string
  message?: string
}

/** The object listening as `bot`. */
export let listening = (chats: Chats, bot: Bot): ReturnType<Chats['get']> =>
  chats.get(chats.idFromName(
    bot.connection ? `connection:${bot.connection}` : `platform:${bot.via}`,
  ))

// The built integrations the host's own bot speaks through for `via`: those
// that chat there and are signed in to, not pasted.
let ours = async (host: ChatHost, via: string) => {
  let { installed } = await host.connections()
  return (await installed()).filter((i) => i.chat == via && !host.keyed(i))
}

// The signing secret of a platform's Events API lives with its OAuth client.
export let signing = async (
  host: ChatHost,
  via: string,
): Promise<string | undefined> => {
  let { client, seeds } = await host.connections()
  let i = seeds().find((i) => i.chat == via && i.chat_grant)
  let kept = i?.client ? await client(i.client) : undefined
  return kept?.secret ? kept.signing : undefined
}

export let keptOn = async (host: ChatHost, p: Platform): Promise<boolean> =>
  !!await (p.hook ? signing(host, p.name) : platformBot(host, p.name))

// Whether the host's own bot is kept for `p`, asked once a request
// (`recalled`), so a page asks it as it starts (`keptAhead`).
export let botKept = (host: ChatHost, p: Platform): Promise<boolean> =>
  host.recalled(`chat kept ${p.name}`, () => keptOn(host, p))

/** Ask the vault which platforms the host's own bots are kept for, which
 * says where an Operator can be added (`reached`), as a page starts: the
 * answer is the platform's, not the space's, so it need not wait on the
 * read that learns the space. A failure is the page's to meet when it asks. */
export let keptAhead = (host: ChatHost): void => {
  for (let p of host.platforms.values()) botKept(host, p).catch(() => {})
}

/** Ask `bot` to listen: what connecting a space to it does, and harmless
 * when it already is. */
export let listen = async (host: ChatHost, bot: Bot): Promise<void> => {
  if (!host.chats || !host.platforms.get(bot.via)?.socket) return
  await listening(host.chats, bot).listen(bot)
}

/** Ask the bot that speaks for `connection` into a voice room of `server`,
 * or out of the one it is in there ({@link VoiceAsk}): answered as
 * {@link Listening.voice} answers. */
export let voice = async (
  host: ChatHost,
  connection: string,
  ask: VoiceAsk,
): Promise<string> => {
  let bot = await botFor(host, connection)
  if (!host.chats || !bot) return 'No bot speaks for this connection now.'
  return await listening(host.chats, bot).voice(ask)
}

/** The voice room of `server` that `account` is in, as the bot that speaks
 * for `connection` sees it; null in none. */
export let voicedIn = async (
  host: ChatHost,
  connection: string,
  server: string,
  account: string,
): Promise<string | null> => {
  let bot = await botFor(host, connection)
  if (!host.chats || !bot) return null
  return await listening(host.chats, bot).voiced(server, account)
}

/** Take the bot out of a voice room a call was in: what hanging up on it
 * does. */
export let leaveVoice = async (
  host: ChatHost,
  room: { connection: string; server: string },
): Promise<void> => {
  await voice(host, room.connection, { server: room.server, room: null })
}

/** The bot that speaks for `connection`, if it chats: the one the space
 * brought, whose token is its pasted key, or else the host's own on its
 * platform. */
export let botFor = async (
  host: ChatHost,
  connection: string,
): Promise<Bot | undefined> => {
  let [b] = await host.read(line`.entity.eid=${connection}&.${CONNECTION}&*`)
  let name = String(comp(b, CONNECTION).integration ?? '')
  let { installed } = await host.connections()
  let i = (await installed()).find((i) => i.name == name)
  if (!i?.chat) return undefined
  return host.keyed(i) ? { via: i.chat, connection } : { via: i.chat }
}

/** After a space connects an integration: if it chats, its bot listens
 * (connections.ts). the host's own bot added to a server serves it for that
 * space alone from now on: another space's connection to the same server
 * ends, so a server moves from one space's Operator to another's whole. The
 * bot goes by its Operator's name in the servers it serves ({@link naming}). */
export let connected = async (
  host: ChatHost,
  connection: string,
): Promise<void> => {
  let bot = await botFor(host, connection)
  if (!bot) return
  let [c] = await host.read(line`.entity.eid=${connection}&.${CONNECTION}&*`)
  if (!bot.connection) {
    let { account } = comp(c, CONNECTION)
    let others = account
      ? (await serving(host, bot.via, String(account)))
        .filter((o) => o.entity.eid != connection)
      : []
    let { ended } = await host.connections()
    for (let o of others) await ended(o.entity.eid)
  }
  await listen(host, bot)
  await Promise.all([naming(host, c), titled(host, c)])
}

/** Each bot that speaks for one of `space`'s chat connections goes by its
 * Operator's name again, in every server it serves: what renaming the
 * Operator does. */
export let renamed = async (host: ChatHost, space: string): Promise<void> => {
  let held = await host.read(
    line`.${CONNECTION}.owner=${space}&.secret.value&*`,
  )
  await Promise.all(held.map((c) => naming(host, c)))
}

// The bot that speaks for connection `c` goes by the name of its space's
// Operator in each of `servers`, where its platform names a bot per server
// ({@link Platform.named}): the host's own bot, whose global name is
// the host's, and a bot a space brought, which keeps the name its owner gave
// it everywhere else. A server that refuses it is reported and the others
// are still named.
let naming = async (
  host: ChatHost,
  c: Bundle | undefined,
  servers = serves(c),
) => {
  let { integration, owner } = comp(c, CONNECTION)
  if (!c || !host.holds(c) || !servers.length) return
  let { installed } = await host.connections()
  let via = (await installed())
    .find((i) => i.name == integration)?.chat
  let p = via ? host.platforms.get(via) : undefined
  if (!p?.named) return
  let space = await (await host.directory()).at(String(owner))
  if (!space || space.trashed) return
  let tags = { request: `${p.name} nickname`, connection: c.entity.eid }
  let token = await speaker(host, p, c.entity.eid).catch((e) => {
    host.caught(e, tags)
  })
  if (!token) return
  await Promise.all(
    servers.map((server) =>
      p.named!(token, server, space.operator, calling(host))
        .catch((e) => host.caught(e, { ...tags, server }))
    ),
  )
}

/** After a space disconnects `bot`'s connection: a bot the space brought
 * stops listening, and the host's own listens on for every other server. */
export let quiet = async (host: ChatHost, bot: Bot): Promise<void> => {
  if (host.chats && bot.connection) await listening(host.chats, bot).stop()
}

// What a bot a space brought says of the servers it is in, kept on its
// connection (`chat_serves`), written only when it changed; in each server
// it joined, it goes by its Operator's name.
export let seated = async (host: ChatHost, connection: string, s: Seated) => {
  let [c] = await host.read(line`.entity.eid=${connection}&.${CONNECTION}&*`)
  if (!c) return
  let had = comp(c, SERVES).servers as string[] | undefined ?? []
  let now = [
    ...new Set(
      'all' in s
        ? s.all
        : 'joined' in s
        ? [...had, s.joined]
        : had.filter((id) => id != s.left),
    ),
  ].sort()
  if (now.join() != had.join() || !comp(c, SERVES).servers) {
    await host.apply(
      [{ entity: { eid: connection }, [SERVES]: { servers: now } }],
    )
    await naming(host, c, now.filter((id) => !had.includes(id)))
  }
  await titled(host, c, now)
}

// What each of `servers` of connection `c` is called, kept on it
// (`chat_serves{names}`) so its Operator's page names them without asking
// the platform on every load: asked of the platform for each it has no name
// for yet. One the bot is not in, or that could not be named now, is asked
// again the next time its bot is seated.
let titled = async (host: ChatHost, c: Bundle, servers = serves(c)) => {
  let names = comp(c, SERVES).names as Record<string, string> | undefined ??
    {}
  let missing = servers.filter((id) => !names[id])
  let { integration } = comp(c, CONNECTION)
  if (!missing.length || !host.holds(c)) return
  let { installed } = await host.connections()
  let via = (await installed())
    .find((i) => i.name == integration)?.chat
  let p = via ? host.platforms.get(via) : undefined
  let about = p?.about
  if (!p || !about) return
  let tags = { request: `${p.name} server`, connection: c.entity.eid }
  let token = await speaker(host, p, c.entity.eid).catch((e) => {
    host.caught(e, tags)
  })
  if (!token) return
  let found = (await Promise.all(missing.map(async (server) =>
    [
      server,
      (await about(token, server).catch((e) => {
        host.caught(e, { ...tags, server })
        return null
      }))?.name,
    ] as const
  ))).filter(([, name]) => name)
  if (!found.length) return
  await host.apply([{
    entity: { eid: c.entity.eid },
    [SERVES]: { names: { ...names, ...Object.fromEntries(found) } },
  }])
}

// The connected connections through which the host's own bot speaks on
// `via`, of those `where` selects.
let through = async (
  host: ChatHost,
  via: string,
  where: string,
): Promise<Bundle[]> => {
  let names = new Set((await ours(host, via)).map((i) => i.name))
  return (await host.read(`${where}&${line`.secret.value`}&*`)).filter((b) =>
    names.has(String(comp(b, CONNECTION).integration))
  )
}

// Those through which a space added the host's own bot to `server`.
export let serving = (
  host: ChatHost,
  via: string,
  server: string,
): Promise<Bundle[]> =>
  through(host, via, line`.${CONNECTION}.account=${server}`)
