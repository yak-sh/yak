// The Builder lends its channel and directory doors to @yaks/operator. Keep
// these lazy: a page read need not load delivery code or start the Operator.
import type { Bundle } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'
import {
  type ChannelPictures,
  conversationOf as drawing,
  conversationRead as reading,
  frameOf as frame,
  operatorFrames as frames,
  operatorRequest as accepting,
} from '@yaks/operator/operator-host'
import type { Env } from './env.ts'
import type { Operator } from './operator-lent.ts'

export * from '@yaks/operator/operator-host'

let channels: ChannelPictures = {
  rooms: async (store, entries) =>
    (await import('./operator-rooms.ts')).roomsBy(store, entries),
  callTitle: async () => {
    let { PLATFORMS } = await import('./chat.ts')
    return (via) => PLATFORMS.get(via)?.title
  },
}

export let conversationOf: typeof drawing = (store, at, open, options) =>
  drawing(store, at, open, { ...options, channels })

export let frameOf: typeof frame = (
  store,
  session,
  from,
  named,
  called,
  opens,
  threaded,
  space,
  deferred,
  paint,
) =>
  frame(
    store,
    session,
    from,
    named,
    called,
    opens,
    threaded,
    space,
    deferred,
    paint,
    channels,
  )

export let operatorFrames: typeof frames = (store, named, place, paint) =>
  frames(store, named, place, paint, channels)

export let conversationRead: typeof reading = (
  operator,
  held,
  args,
  threaded,
  paint,
) => reading(operator, held, args, threaded, paint, channels)

export let operatorRequest: typeof accepting = (
  operator,
  held,
  path,
  args,
  armed,
  threaded,
) =>
  accepting(
    operator,
    held,
    path,
    args,
    armed,
    threaded,
    async (channel) =>
      (await import('./operator-channels.ts')).TAKING.has(channel),
  )

export let operatorReply = async (
  operator: Pick<Operator, 'store'>,
  env: Env,
  space: string,
  path: string,
  args: Record<string, unknown>,
  armed: () => Promise<void> | undefined,
  sender: string | null,
  work: () => Promise<Pick<Operator, 'store' | 'listening' | 'conversing'>>,
): Promise<Response> => {
  let { proposalIntake } = await import(
    '@yaks/operator/operator-proposal'
  )
  let proposal = await proposalIntake(operator, space, path, args, armed)
  if (proposal) return proposal
  let { operatorReply } = await import('@yaks/operator/operator-reply-door')
  let { store } = operator
  return operatorReply(
    store,
    {
      inbound: async (line: Bundle, number) => {
        let { chosen } = await import('./operator-line.ts')
        return (await chosen(store.g, line)).some((l) =>
          l.number == number && l.inbound
        )
      },
      control: async (arrival) => {
        let { kept } = await import('@yaks/phone')
        let { textControl, textStopped } = await import('./operator-signup.ts')
        await store.g.apply([...kept(arrival, []), ...textControl(arrival)], {
          trusted: true,
        })
        return textStopped(store.g, arrival)
      },
      replies: async () => {
        let { beginning, hear, itemOf, letterOf, textOf } = await import(
          './operator-channels.ts'
        )
        return {
          begin: beginning(env, space, work),
          hear: async (request, say, id, options) => {
            let { directoryOf } = await import('./directory.ts')
            let at = await directoryOf(env.STORE).at(space)
            if (!at || at.trashed) {
              throw refuse('missing', 'That space is gone.')
            }
            return hear(
              await work(),
              env,
              at,
              request,
              say,
              itemOf(id, say, options),
            )
          },
          letterOf: (thread) => letterOf(store, thread),
          textOf: (address) => textOf(store, address),
        }
      },
    },
    space,
    path,
    args,
    armed,
    sender,
  )
}
