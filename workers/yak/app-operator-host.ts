// Bind app Operator routes to the Worker's stores and model providers.
import type { Graph } from '@yaks/graph'
import type { Updates } from '@yaks/operator/app-decision-ask'
import {
  answered as returned,
  telling as postDecision,
} from '@yaks/operator/app-decisions'
import { metaOf } from '@yaks/store/meta'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Answer } from '@yaks/serving/api-answers'
import {
  appNotice as notice,
  type AppOperator,
  chat as chatting,
  record as recording,
  reviewHandoff as reviewing,
  send as sending,
  tell as telling,
} from '@yaks/operator/app-operator'
import type { ReviewDelivery } from '@yaks/workflow/effects'
import type { Stored } from './facets/store.ts'
import { appStore, directory, directoryOf, fetch } from './directory.ts'
import { bound, type Env } from './env.ts'

let modelFor = async (env: Env, space: Space) => {
  let [
    { BASE, namedBy },
    { heldBases },
    { meta },
    { agents, serving },
    { ready },
    { keyed },
    { beyondPlan },
    { paid },
    { listPrice },
  ] = await Promise.all([
    import('@yaks/model/app-models'),
    import('@yaks/operator/operator-persona'),
    import('./speaks.ts'),
    import('./config.ts'),
    import('./providers.ts'),
    import('./platform-keys.ts'),
    import('@yaks/billing/standing'),
    import('@yaks/platform/plans'),
    import('@yaks/model'),
  ])
  let base = await namedBy(heldBases(meta(env), env.CLOCK), BASE)
  let keys = await keyed(env)
  // The chat asks on yaks.app's key, so it asks a model the space's plan
  // pays for rather than be refused one.
  return [
    ...base ? [base] : [],
    ...paid(space.tier) ? agents.operator : agents.free,
  ].find(({ provider, model }) =>
    ready(keys, provider, serving) &&
    !beyondPlan(space, model, listPrice(model)?.output ?? 0)
  )
}

let host = (env: Env): AppOperator => ({
  site: env,
  secret: env.SESSION_SECRET,
  clock: env.CLOCK,
  blobs: env.BLOBS,
  directory: () => directory(bound(env.DIRECTORY, fetch, env)),
  appStore: (space, app) => appStore(env.STORE, space, app, env),
  builder: (space) => async (make) =>
    (await import('./build-door.ts')).builderOf(env, space)(make),
  apply: async (space, who, rows) =>
    (await import('./build-door.ts')).storeApply(env, space, who, rows),
  reads: async (space, who) =>
    (await import('./build-door.ts')).storeReads(env, space, who),
  send: async (space, who, words) =>
    (await import('./build-door.ts')).storeSend(env, space, who, words),
  keep: async (space, name, mime, sent) =>
    (await import('./channels-host.ts')).keepFile(
      env,
      space,
      name,
      mime,
      sent,
    ),
  model: (space) => modelFor(env, space),
})

let binding = (answer: Answer<AppOperator>): Answer<Env> => (asked) =>
  answer({ ...asked, env: host(asked.env) })

export let chat: Answer<Env> = binding(chatting)
export let record: Answer<Env> = binding(recording)
export let send: Answer<Env> = binding(sending)
export let tell: Answer<Env> = binding(telling)

export let reviewHandoff =
  (at: Stored) => async (review: ReviewDelivery): Promise<void> => {
    if (at.context || !at.app || !at.env.STORE) return
    let env = at.env as Env
    await reviewing(
      host(env),
      () => directoryOf(env.STORE).appAt(at.app!),
      at.graph,
    )(review)
  }

export let appNotice = async (
  env: Env,
  space: Space,
  app: Pick<App, 'eid' | 'slug'>,
  owner: string,
  key: string,
  say: string,
): Promise<Response> => {
  let { builderOf } = await import('./build-door.ts')
  return await notice(builderOf(env, space.eid), space, app, owner, key, say)
}

/** The way from this app's store to its space's Updates, null where it holds
 * no app or runs a preview. */
export let updating = (at: Stored) => async (): Promise<Updates | null> => {
  let { STORE } = at.env
  if (!STORE || !at.app || at.context) return null
  let dir = directoryOf(STORE)
  let found = await dir.appAt(at.app)
  return found && {
    app: at.app,
    tell: async (message) => {
      let { spaceGraph } = await import('./build-door.ts')
      let g = spaceGraph(at.env as Env, found.space.eid)
      await postDecision(g)(message)
    },
    owner: () => dir.asked(found.space),
  }
}

export let decisionAnswered = (
  env: Env,
  g: Graph,
  eid: string,
): Promise<void> =>
  returned(
    async (app) => {
      let found = await directoryOf(env.STORE).appAt(app)
      return found && metaOf(appStore(env.STORE, found.space, found.app, env))
    },
    g,
    eid,
  )
