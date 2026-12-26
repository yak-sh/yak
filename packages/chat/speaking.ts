// The bot that speaks for a chat connection: its credential, the servers it
// serves, and what a call to its platform is made with.
import type { Bundle, Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import type { ChatHost } from './host.ts'
import { type Calling, type Platform, within } from './mod.ts'

export let CONNECTION = 'connection'

export let HEARS = 'chat_hears'

export let SERVES = 'chat_serves'

export let comp = (b: Bundle | undefined, name: string) =>
  (b?.[name] ?? {}) as Comp

/** The servers a chat connection posts into: the one the host's own bot was
 * added to, its `account`, or every one a bot the space brought is in
 * (`chat_serves`). */
export let serves = (c: Bundle | undefined): string[] => {
  let { servers } = comp(c, SERVES)
  if (Array.isArray(servers)) return servers.map(String)
  let { account } = comp(c, CONNECTION)
  return account ? [String(account)] : []
}

// What a call to a platform is lent: the invocation's observer, and its clock.
export let calling = (host: ChatHost): Calling => ({
  observe: host.observe(),
  clock: host.clock,
})

/** The host's own bot on `via`: the one its OAuth client keeps, read from
 * the vault alone (the integrations are this build's own seeds), and none
 * where no vault is set up. */
export let platformBot = async (
  host: ChatHost,
  via: string,
): Promise<string | undefined> => {
  let { client, seeds } = await host.connections()
  for (let i of seeds().filter((i) => i.chat == via && !host.keyed(i))) {
    let bot = i.client && (await client(i.client))?.bot
    if (bot) return bot
  }
}

// The credential of the bot that speaks on `p` for `connection`
// (@yaks/connections `botOf`).
export let speaker = async (
  host: ChatHost,
  p: Platform,
  connection?: string,
): Promise<string> => {
  let { botOf } = await host.connections()
  let token = connection
    ? await botOf(connection)
    : await platformBot(host, p.name)
  if (!token) {
    throw new Error(
      `No ${p.title} bot speaks for this connection now: connect ${p.title} again.`,
    )
  }
  return token
}

// The bot token of `at.connection` and the server of `at.room`, refused
// where the room is outside the servers the connection serves.
export let heldBy = async (
  host: ChatHost,
  p: Platform,
  at: { connection: string; room: string; server?: string },
): Promise<{ token: string; server: string }> => {
  let [c] = await host.read(line`.entity.eid=${at.connection}&.${CONNECTION}&*`)
  let held = host.holds(c) ? serves(c) : []
  let token = held.length ? await speaker(host, p, at.connection) : ''
  let server = await within(
    at,
    held,
    async () => at.server ?? await p.server?.(token, at.room, calling(host)),
  )
  return { token, server }
}
