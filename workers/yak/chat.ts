// yaks.app's chat bots (@yaks/chat, D-465): the platforms it loads, and the
// directory, vault, stores and Operator its bots are lent. Each part is loaded
// as it is used: the Operator's channels import the platform list alone.
import { platforms } from '@yaks/chat'
import * as arrivals from '@yaks/chat/arrivals'
import { Listening as Listener } from '@yaks/chat/bot-object'
import * as bots from '@yaks/chat/bots'
import * as posting from '@yaks/chat/chatters'
import type { ChatHost } from '@yaks/chat/host'
import * as people from '@yaks/chat/people'
import * as places from '@yaks/chat/places'
import * as reads from '@yaks/chat/reads'
import type { Integration } from '@yaks/connections'
import { holds, keyed } from '@yaks/connections/answers'
import { discord } from '@yaks/discord'
import type { Bundle } from '@yaks/graph'
import type { Channel } from '@yaks/notify/whereabouts'
import type { App, Space } from '@yaks/platform/directory-types'
import { url } from '@yaks/platform/host'
import {
  accountLink,
  integrationLogo,
  managePath,
  OPERATOR_ICON,
} from '@yaks/platform/routes'
import { slack } from '@yaks/slack'
import { bound, caught, observer } from '@yaks/workerd/defects'
import { recall } from '@yaks/workerd/hops'
import type { Env } from './env.ts'
import type { Who } from './session.ts'

let need = async () => ({
  ...await import('@yaks/connections'),
  ...await import('./connections.ts'),
  ...await import('@yaks/connections/vault'),
})
let graph = async (env: Env, who?: Who) => (await need()).ctxOf(env, who).graph
let directory = async (env: Env) =>
  (await import('./directory.ts')).directoryOf(env.STORE)

/** The chat platforms yaks.app hears and answers on, by name. */
export let PLATFORMS: ChatHost['platforms'] = platforms([discord, slack])

/** What this Worker lends its chat bots. A space or app it is handed is the
 * directory's own row, whole. A binding is read from `env` as it is used, so a
 * host kept for an object's life sees what `env` holds then. */
export let chatHost = (env: Env): ChatHost => ({
  platforms: PLATFORMS,
  get clock() {
    return env.CLOCK
  },
  observe: observer,
  caught,
  bound: (run) => bound(run),
  recalled: (key, run) => recall('vault', key, run),
  read: async (q) => await (await graph(env)).read(q as never) as Bundle[],
  apply: async (rows) => await (await graph(env)).apply(rows),
  directory: () => directory(env),
  holds,
  keyed: (i) => keyed(i as Integration),
  connections: async () => {
    let c = await need()
    let ctx = c.ctxOf(env)
    return {
      installed: () => c.installed(ctx.graph.read),
      seeds: c.seeds,
      botOf: (connection) => c.botOf(ctx, connection),
      botFrom: (row, i) => c.botFrom(ctx, row, i as Integration),
      client: async (name) =>
        c.vaulted(env) ? await c.registered(c.vaultOf(env), name) : undefined,
      ended: (connection) => c.ended(env, connection),
      usedBy: (space, app, connection) => c.usedBy(env, space, app, connection),
      chatRows: async (space) => c.chatRows(await directory(env), space),
    }
  },
  keep: async (space, app, rows) => {
    let [{ appStore }, { KERNEL, metaOf }] = await Promise.all([
      import('./directory.ts'),
      import('@yaks/store/meta'),
    ])
    return metaOf(appStore(env.STORE, space as Space, app as App, env))
      .apply(rows, KERNEL)
  },
  present: async ({ person, channel, state }) =>
    (await import('./whereabouts.ts'))
      .present(env, { person, channel: channel as Channel, state }),
  get chats() {
    return env.CHATS
  },
  get relay() {
    return env.VOICE_RELAY && env.VOICE_RELAY_KEY
      ? { url: env.VOICE_RELAY, key: env.VOICE_RELAY_KEY }
      : undefined
  },
  pages: {
    site: 'yaks.app',
    icon: url(env, OPERATOR_ICON),
    profile: url(env, managePath('profile')),
    account: (integration) => accountLink(url(env), integration).href,
    logo: (i) => integrationLogo(i, env),
    adding: async (space, i) =>
      (await import('@yaks/connections/connection-reads'))
        .addingAt(env, space, i as Integration),
  },
  operator: {
    ask: (space) => async (...asked) =>
      (await import('./build-door.ts')).kernelOf(env, space)(...asked),
    spaceFor: async (person) =>
      (await import('./operator-texts.ts')).spaceFor(env, person),
    linked: async (space, { person, role, from, name }) =>
      (await import('./build-door.ts')).storeJoin(
        env,
        space as Space,
        { person, role: role as Who['role'] },
        { act: 'linked', from, name },
      ),
    joinedEarly: async (space, ...asked) =>
      (await import('./chat-voice.ts'))
        .joinedEarly(env, space as Space, ...asked),
  },
})

let over =
  <A extends unknown[], R>(run: (host: ChatHost, ...args: A) => R) =>
  (env: Env, ...args: A): R => run(chatHost(env), ...args)

export let chatters = over(posting.chatters)
export let appChatters = over(posting.appChatters)
export let recent = over(reads.recent)
export let basicsOf = over(reads.basicsOf)
export let apiRead = over(reads.apiRead)
export let keptAhead = over(bots.keptAhead)
export let voice = over(bots.voice)
export let voicedIn = over(bots.voicedIn)
export let leaveVoice = over(bots.leaveVoice)
export let botFor = over(bots.botFor)
export let connected = over(bots.connected)
export let renamed = over(bots.renamed)
export let quiet = over(bots.quiet)
export let linked = over(people.linked)
export let directTo = over(people.directTo)
export let sayDirect = over(people.sayDirect)
export let ownLinks = over(people.ownLinks)
export let guestOf = over(people.guestOf)
export let offers = over(places.offers)
export let reached = over(places.reached)
export let events = over(arrivals.events)
export let arrived = over(arrivals.arrived)
export let carryDirect = over(arrivals.carryDirect)
export let linkedNow = over(arrivals.linkedNow)

/** Choose the room an Operator hears in full, written as `who`. */
export let choose = (
  env: Env,
  who: Who,
  space: string,
  connection: string,
  room: string | null,
): Promise<void> =>
  places.choose(
    {
      ...chatHost(env),
      apply: async (rows) => await (await graph(env, who)).apply(rows),
    },
    space,
    connection,
    room,
  )

/** The object listening on one bot's socket (index.ts `Chats`). */
export class Listening extends Listener {
  constructor(
    state: ConstructorParameters<typeof Listener>[0],
    env: Env,
    open?: ConstructorParameters<typeof Listener>[2],
    clock?: ConstructorParameters<typeof Listener>[3],
  ) {
    super(state, chatHost(env), open, clock)
  }
}
