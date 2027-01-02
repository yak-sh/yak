// The Builder lends its channel and directory doors to @yaks/operator. Keep
// these lazy: a page read need not load delivery code or start the Operator.
import type { Bundle } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'
import type { ChannelPictures } from '@yaks/operator/operator-host'
import { threadChat } from '@yaks/operator/operator-replies'
import type { OperatorStore } from '@yaks/operator/operator-store'
import type { Lent } from '@yaks/operator/routes'
import { directory, directoryOf, fetch as dirFetch } from './directory.ts'
import type { Env } from './env.ts'
import type { Ticket } from '@yaks/operator/operator-call-words'
import type { Operator } from './operator-lent.ts'

/** The rooms and call names a conversation's drawing asks this Worker for. */
export let channels: ChannelPictures = {
  rooms: async (store, entries) =>
    (await import('./operator-rooms.ts')).roomsBy(store, entries),
  callTitle: async () => {
    let { PLATFORMS } = await import('./chat.ts')
    return (via) => PLATFORMS.get(via)?.title
  },
}

// A call's module and what it is lent, loaded as one comes.
let calls = async (env: Env) => {
  let [calls, { callsHost }] = await Promise.all([
    import('@yaks/operator/operator-calls'),
    import('./calls-host.ts'),
  ])
  return { ...calls, host: callsHost(env) }
}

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
    (await import('./channels-host.ts')).TAKING.has(channel),
  threaded: (space) => threadChat(env.OPERATOR_THREAD_SPACES, space),
  heard: async (held, space, args) => {
    let { heardAt } = await import('./channels-host.ts')
    return heardAt(await work(), env, held, space, args)
  },
  tell: async (space, event) => {
    let { told } = await import('./channels-host.ts')
    await told(store, env, space, event, work)
  },
  support: async (space, answer) => {
    let { heard } = await import('./support-reply.ts')
    return heard(env, store, answer, space, work)
  },
  chat: async (space, person, args) => {
    let { chatHeard } = await import('./channels-host.ts')
    return chatHeard(
      await work(),
      env,
      space,
      person,
      args as Parameters<typeof chatHeard>[4],
    )
  },
  call: async (space, ticket, wire) => {
    let { answering, host } = await calls(env)
    await answering(host, await work(), space, ticket as Ticket, armed, wire)
  },
  ringing: async (space, ticket) => {
    let [{ wordless }, { ringing, host }] = await Promise.all([
      import('@yaks/operator/operator-call-opening'),
      calls(env),
    ])
    return ringing(host, await work(), space, ticket as Ticket, armed)
      .catch((error) => {
        if (wordless(error)) return ''
        throw error
      })
  },
  carried: async (space, ticket) => {
    let [{ carrying }, { host }] = await Promise.all([
      import('@yaks/operator/operator-carried'),
      calls(env),
    ])
    return carrying(host, await work(), space, ticket as Ticket, armed)
  },
  voice: async (space, person, request) => {
    let { browserCall, host } = await calls(env)
    return browserCall(host, await work(), space, person, request, armed)
  },
  channels: (space) => ({
    inbound: async (line: Bundle, number) => {
      let { chosen } = await import('@yaks/connections/own-numbers')
      return (await chosen(store.g, line)).some((l) =>
        l.number == number && l.inbound
      )
    },
    control: async (arrival) => {
      let { kept } = await import('@yaks/phone')
      let { textControl, textStopped } = await import(
        '@yaks/phone/opt-out'
      )
      await store.g.apply([...kept(arrival, []), ...textControl(arrival)], {
        trusted: true,
      })
      return textStopped(store.g, arrival)
    },
    replies: async () => {
      let { beginning, hear } = await import('./channels-host.ts')
      let { itemOf, textOf } = await import('@yaks/operator/operator-hearing')
      let { letterOf } = await import('@yaks/operator/operator-mail')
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
