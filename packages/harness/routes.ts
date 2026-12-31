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

import { finishes, type Route } from '@yaks/api'
import { signins } from '@yaks/connections'
import type { Host } from '@yaks/host'
import type { Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import {
  accountEid,
  type Limit,
  type Model,
  ModelError,
  serving,
} from '@yaks/model'
import {
  ACCOUNT,
  type AccountAsked,
  type AccountGiven,
  accounting,
  answering,
  PATH,
  TURN,
} from '@yaks/model/step'
import * as systemProcess from '@yaks/process/system'
import { limitReadings } from '@yaks/session/accounts'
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

// Each provider, asked only on an account its plan's limit leaves room on:
// past it a request spends paid credits. A step names the account
// `POST /model/account` gave it, where weekly pace was weighed, and is signed
// with that account or refused, so what its asker recorded stays true; the
// directory it names is never read unless it is an account offered here.
let within = (
  h: Parameters<typeof accounts>[0],
  env: Parameters<typeof accounts>[1],
  all: Record<string, Model>,
): Record<string, Model> => {
  let { account } = accounts(h, env, all)
  return Object.fromEntries(
    Object.entries(all).map(([name, model]) => {
      let provider = identityEid('provider', [name])
      let ask: Model = async (req) => {
        let named = req.account ? accountEid(req.account) : undefined
        let { using, home, spent } = await account?.({
          provider,
          realtime: true,
          ...named ? { account: named } : {},
        }, { continuing: true }) ?? {}
        if (spent) throw new ModelError('limit', spent)
        if (named && (!home || using?.account != named)) {
          throw new ModelError(
            'limit',
            'The account this step was given has no room left',
          )
        }
        let signed = home && model.subscription?.model || model
        return await signed({ ...req, account: home })
      }
      return [name, Object.assign(ask, model)]
    }),
  )
}

// The account another host's step is to be asked on: what this machine's own
// steps are given (./providers.ts `accounts`), by the same pace, tiers and
// reserved account.
let choosing = (
  h: Parameters<typeof accounts>[0],
  env: Parameters<typeof accounts>[1],
  all: Record<string, Model>,
) => {
  let { account } = accounts(h, env, all)
  return async (
    { using: said, continuing }: AccountAsked,
  ): Promise<AccountGiven> => {
    let asked = Object.fromEntries(
      ['grade', 'work', 'model', 'account', 'realtime']
        .flatMap((k) => said[k] == null ? [] : [[k, said[k]]]),
    )
    if (!account) return { using: asked }
    let given = await account(asked, { continuing: continuing === true })
    if (given.spent) return { using: asked, spent: given.spent }
    let ids = [given.using?.provider, given.using?.model].map(String)
    let [from, to] = await Promise.all(
      ids.map(async (id) => (await h.g.get([id], ['provider', 'model']))[0]),
    )
    let provider = from?.provider as Comp | undefined
    let model = to?.model as Comp | undefined
    if (!provider || !model) {
      return { using: asked, spent: 'No provider lent here serves that model.' }
    }
    let context = Number(model.context ?? provider.context)
    return {
      ...given,
      provider: String(provider.name),
      model: {
        name: String(model.name),
        ...model.grade ? { grade: String(model.grade) } : {},
        ...context ? { context } : {},
      },
    }
  }
}

/** `POST /model/step`: one model step, answered from the providers `serve`
 * names and streamed as it arrives. `POST /model/account`: which account such
 * a step is to be asked on, or why it waits. `providers` are ones the caller
 * already holds, beside the config's. `POST /operator/turn`: a whole turn,
 * answered as `operator` says. */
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
      return named({ ...all, ...options.providers }, names)
    })()
  let env = options.env ?? systemProcess.env.get
  // What a step says of its plan is kept here too: the space that asked keeps
  // its own copy, and pace is weighed from this graph's.
  let kept = async (model: string, limits?: Limit[]) => {
    try {
      let rows = await limitReadings(
        h.g,
        limits,
        identityEid('model', [model]),
      )
      if (rows.length) await h.g.apply(rows, { trusted: true })
    } catch (error) {
      reporting(host, PATH)(error)
    }
  }
  let serve: Model = async (request) => {
    let lent = within(h, env, await providers())
    try {
      let reply = await serving(host.graph, lent)(request)
      await kept(request.model, reply.limits)
      return reply
    } catch (error) {
      if (error instanceof ModelError) await kept(request.model, error.limits)
      throw error
    }
  }
  let step = answering(serve, reporting(host, PATH))
  return [{
    method: 'POST',
    path: PATH,
    // A reply cut once it has shown text ends its turn: the other host never
    // asks for it again. So a server that is stopping lets it finish.
    handle: (request) => {
      finishes(request)
      return step(request)
    },
  }, {
    method: 'POST',
    path: ACCOUNT,
    handle: accounting(
      async (asked) => choosing(h, env, await providers())(asked),
      reporting(host, ACCOUNT),
    ),
  }]
}
