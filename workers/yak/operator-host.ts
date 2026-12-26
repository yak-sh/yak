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
} from '@yaks/operator/operator-host'
import { threadChat } from '@yaks/operator/operator-replies'
import type { OperatorStore } from '@yaks/operator/operator-store'
import type { Lent } from '@yaks/operator/routes'
import { directory, directoryOf, fetch as dirFetch } from './directory.ts'
import type { Env } from './env.ts'
import type { Ticket } from './operator-calls.ts'
import type { Operator } from './operator-lent.ts'

export * from '@yaks/operator/operator-host'

export let channels: ChannelPictures = {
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

/** What a space's object lends its store's `/operator/*` routes
 * (@yaks/operator/routes): the Operator `work` makes, the alarm its writes arm,
 * and this Worker's directory, channels and calls. */
export let operatorDoors = (
  env: Env,
  store: OperatorStore,
  work: () => Promise<Operator>,
  armed: Lent['armed'] = () => undefined,
  own: Partial<Lent> = {},
): Lent => ({
  store,
  work,
  armed,
  at: async (space) => await directoryOf(env.STORE).at(space) ?? null,
  seat: (space, person, administrative) =>
    directoryOf(env.STORE).seat(space, person, administrative),
  across: async () => (await import('./build-door.ts')).acrossSpaces(env),
  bases: async () => {
    let [{ bases }, { meta }] = await Promise.all([
      import('@yaks/operator/operator-persona'),
      import('./speaks.ts'),
    ])
    return bases(meta(env))
  },
  copy: (entities) =>
    directory({ fetch: (req: Request) => dirFetch(req, env) }).apply({
      entities,
    }),
  takes: async (channel) =>
    (await import('./operator-channels.ts')).TAKING.has(channel),
  threaded: (space) => threadChat(env.OPERATOR_THREAD_SPACES, space),
  heard: async (held, space, args) => {
    let { heardAt } = await import('./operator-channels.ts')
    return heardAt(await work(), env, held, space, args)
  },
  tell: async (space, event) => {
    let { told } = await import('./operator-channels.ts')
    await told(store, env, space, event, work)
  },
  support: async (space, answer) => {
    let { heard } = await import('./support-reply.ts')
    return heard(env, store, answer, space, work)
  },
  chat: async (space, person, args) => {
    let { chatHeard } = await import('./operator-channels.ts')
    return chatHeard(
      await work(),
      env,
      space,
      person,
      args as Parameters<typeof chatHeard>[4],
    )
  },
  call: async (space, ticket) => {
    let { answering } = await import('./operator-calls.ts')
    return answering(env, await work(), space, ticket as Ticket, armed)
  },
  carried: async (space, ticket) => {
    let { carrying } = await import('./operator-carried.ts')
    return carrying(env, await work(), space, ticket as Ticket, armed)
  },
  voice: async (space, person, request) => {
    let { browserCall } = await import('./operator-calls.ts')
    return browserCall(env, await work(), space, person, request, armed)
  },
  channels: (space) => ({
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
          let at = await directoryOf(env.STORE).at(space)
          if (!at || at.trashed) throw refuse('missing', 'That space is gone.')
          let item = itemOf(id, say, options)
          return hear(await work(), env, at, request, say, item)
        },
        letterOf: (thread) => letterOf(store, thread),
        textOf: (address) => textOf(store, address),
      }
    },
  }),
  ...own,
})
