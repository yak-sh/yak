// The chatters a host's stores post through (@yaks/host/senders `Chatter`): one
// per platform, each speaking as the bot of the message's connection.
import { line } from '@yaks/query'
import type { Chatter } from '@yaks/host/senders'
import type { ChatHost } from './host.ts'
import { confined } from './mod.ts'
import { calling, comp, CONNECTION, serves, speaker } from './speaking.ts'

let operatorAppearance = async (host: ChatHost, connection: string) => {
  let [held] = await host.read(line`.entity.eid=${connection}&.${CONNECTION}`)
  let { owner } = comp(held, CONNECTION)
  if (!owner) return
  let space = await (await host.directory()).at(String(owner))
  if (space && !space.trashed) {
    return { name: space.operator, icon: host.pages.icon }
  }
}

/** The chatters stores post through, one per platform. Each uses the bot of
 * the connection and, where supported, the Operator's current appearance. */
export let chatters = (
  host: ChatHost,
  from: 'operator' | 'app',
): Record<string, Chatter> =>
  Object.fromEntries(
    [...host.platforms.values()].map((p) => {
      let { working } = p
      return [
        p.name,
        {
          post: async (chat) => {
            let token = await speaker(host, p, chat.connection)
            let appearance = from == 'operator' && p.messageAppearance &&
                chat.connection
              ? await operatorAppearance(host, chat.connection)
              : undefined
            return p.send(token, { ...chat, appearance }, calling(host))
          },
          ...working
            ? {
              working: {
                every: working.every,
                show: async (at) =>
                  working.show(
                    await speaker(host, p, at.connection),
                    at.room,
                    calling(host),
                  ),
              },
            }
            : {},
        } satisfies Chatter,
      ]
    }),
  )

/** The chatters an app's store posts its rows through, one per
 * platform that says which server a room is in: the shared chatters,
 * {@link confined} to the servers of a connection that `at()`'s space owns,
 * the app `uses`, and that chats on that platform, connected
 * ({@link serves}). So an app's row reaches only rooms of its own
 * connection's servers. */
export let appChatters = (
  host: ChatHost,
  at: () => { space?: string | null; app?: string | null },
): Record<string, Chatter> => {
  let all = chatters(host, 'app')
  return Object.fromEntries(
    [...host.platforms.values()].filter((p) => p.server).map((p) => [
      p.name,
      confined(all[p.name], {
        serves: async (connection) => {
          let { space, app } = at()
          if (!space || !app) return []
          let { usedBy, installed } = await host.connections()
          let b = await usedBy(space, app, connection) ?? undefined
          let c = comp(b, CONNECTION)
          if (!host.holds(b)) return []
          let i = (await installed())
            .find((i) => i.name == c.integration)
          return i?.chat == p.name ? serves(b) : []
        },
        server: async ({ connection, room }) =>
          p.server!(await speaker(host, p, connection), room, calling(host)),
      }),
    ]),
  )
}
