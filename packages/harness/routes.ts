// The routes facet, exported as `@yaks/harness/routes`: where a `yak` host
// that lists the harness and serves `web` answers a model step another host
// forwards to it (@yaks/model/step), from this machine's own providers. That
// is the serving end of a provider that is a machine
// (`provider{name, transport: 'machine', machine}`): the other host sends a
// model request, and the credentials and command lines that answer it stay
// here.
//
// Which providers answer is the config's to say (`serve`, by `provider.name`),
// and naming none answers nothing: listing the harness lends no subscription.
// Where the config names who answers them (`operator`), it also answers a
// whole turn of a conversation the other host holds (`POST /operator/turn`,
// ./turns.ts): the turn's words in, its own agent's reply out, in a step's
// form, written as whoever the host says asks.
//
// The routes say nothing of who may ask. A machine opens them to another host
// the way it opens any path, such as @yaks/tunnel's `callers.operator`.

import type { Route } from '@yaks/api'
import { signins } from '@yaks/connections'
import type { Host } from '@yaks/host'
import { identityEid } from '@yaks/graph/identity'
import { type Model, ModelError, serving } from '@yaks/model'
import { answering, PATH, TURN } from '@yaks/model/step'
import * as systemProcess from '@yaks/process/system'
import { pooledHttp } from './http.ts'
import type { Opts } from './local.ts'
import { accounts, configured, lending } from './providers.ts'
import { hosted } from './store.ts'
import { type Turns, turns } from './turns.ts'

/** What a config file can set for this facet. */
export type Options = {
  /** the providers whose models this machine answers another host's model
   * steps from, by `provider.name`; none answers nothing */
  serve?: string[]
  /** who answers another host's whole turns: none answers none */
  operator?: Turns
}

// The ones of `all` the config names. A name no configured plugin serves is a
// mistake in the config, said at the first step rather than answered as a
// model nobody serves.
let named = (
  all: Record<string, Model>,
  names: string[],
): Record<string, Model> => {
  let missing = names.filter((name) => !Object.hasOwn(all, name))
  if (missing.length) {
    throw new Error(
      `serve names ${missing.join(', ')}, which no plugin of this config ` +
        `serves: ${Object.keys(all).join(', ') || 'none'}`,
    )
  }
  return Object.fromEntries(names.map((name) => [name, all[name]]))
}

// Each provider, asked nothing while the plan it spends has no room, as a step
// this machine takes itself is not (@yaks/session/accounts `accountUsing`):
// past a plan's limit a request spends paid credits.
let within = (
  h: Parameters<typeof accounts>[0],
  env: Parameters<typeof accounts>[1],
  all: Record<string, Model>,
): Record<string, Model> => {
  let { account } = accounts(h, env, all)
  if (!account) return all
  return Object.fromEntries(
    Object.entries(all).map(([name, model]) => {
      let provider = identityEid('provider', [name])
      let ask: Model = async (req) => {
        let { spent } = await account({ provider }, { continuing: true })
        if (spent) throw new ModelError('limit', spent)
        return await model(req)
      }
      return [name, Object.assign(ask, model)]
    }),
  )
}

/** `POST /model/step`: one model step, answered from the providers `serve`
 * names and streamed as it arrives. `providers` are ones the caller already
 * holds, beside the config's. `POST /operator/turn`: a whole turn, answered
 * as `operator` says. */
export let routes = (
  host: Host,
  options: Options & Pick<Opts, 'env' | 'http' | 'providers'> = {},
): Route[] => [...steps(host, options), ...turning(host, options.operator)]

let reporting = (host: Host, path: string) => (error: unknown) =>
  host.report?.(error, { during: { request: path } })

let turning = (host: Host, operator?: Turns): Route[] =>
  operator
    ? [{
      method: 'POST',
      path: TURN,
      handle: async (request) => {
        let actor = await host.who(request)
        if (!actor?.by) {
          return Response.json(
            { error: "a turn is somebody's words" },
            { status: 403 },
          )
        }
        return await answering(
          turns(host.graph, actor, operator, {
            person: host.config.person,
            blobs: host.artifacts,
          }),
          reporting(host, TURN),
        )(request)
      },
    }]
    : []

let steps = (
  host: Host,
  options: Options & Pick<Opts, 'env' | 'http' | 'providers'>,
): Route[] => {
  let names = options.serve ?? []
  if (!names.length) return []
  let h = hosted(host)
  // Loaded by the first step: a server that is never asked imports no
  // provider.
  let lent: Promise<Record<string, Model>> | undefined
  let providers = () =>
    lent ??= (async () => {
      let http = pooledHttp(options.http)
      host.defer(http.close)
      let all = await configured(
        h.plugins,
        lending(
          h,
          signins(h),
          http.fetch,
          options.env ?? systemProcess.env.get,
        ),
      )
      let env = options.env ?? systemProcess.env.get
      return within(h, env, named({ ...all, ...options.providers }, names))
    })()
  let serve: Model = async (request) =>
    await serving(host.graph, await providers())(request)
  return [{
    method: 'POST',
    path: PATH,
    handle: answering(serve, reporting(host, PATH)),
  }]
}
