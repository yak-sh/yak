// The effects of an app's store a host runs for the workers that hold them
// (@yaks/directory/relay `Relays`): their handlers, over the door of the store
// that rang instead of inside it. The host lends the keys, the uploads and the
// Operators they need.
import type {
  Caller,
  OperationsEnv,
  OperationsHost,
  operationsOf,
} from '@yaks/release/app-operations'
import type { storeCommands } from '@yaks/connector/store-commands'
import type { Door } from '@yaks/durable-object/door'
import type { Clock } from '@yaks/fp'
import type { Directory } from '@yaks/platform/directory-client'
import type { StoreModels } from '@yaks/serving/store-models'
import type { Go } from '@yaks/tools/over'
import { readTools } from '@yaks/connector/app-commands'
import type { Vocab, VocabDoc } from '@yaks/vocab'
import { answering } from '@yaks/effects/invocation'
import { turnsOver } from '@yaks/session/turn-door'
import { callsOver } from '@yaks/tools/call-door'
import type { App, Space } from '@yaks/platform/directory-types'
import { effects as builders } from '@yaks/builders/effects'
import { STAND } from '@yaks/tools/stand'
import type { Relays } from '@yaks/directory/relay'
import { readied, relaying } from '@yaks/directory/relay'
import { effects as documents } from '@yaks/documents/effects'
import type { Claim, Handlers } from '@yaks/effects'
import type { Graph, ReadTx } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { effects as operator } from './effects.ts'
import type { AppAbout } from '@yaks/platform/app-letters'
import { relayed } from '@yaks/platform/app-steps'
import { SANDBOX_IMAGE } from '@yaks/platform/config'
import { effects as selling } from '@yaks/selling/effects'
import { effects as speech } from '@yaks/speech/effects'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { caught } from '@yaks/workerd/defects'
import { effects as workflow } from '@yaks/workflow/effects'
import type { Expiry } from '@yaks/store/store-expiry'
import { lexiconOver, telling } from '@yaks/directory/lexicon'
import { declares, graphOver, reaching } from '@yaks/store/store-graph'
import { waits } from '@yaks/directory/maintenance'

/** The store that rang, as its handlers are given it: its graph is over the
 * store's door. */
export type RelayedStore<E> = {
  env: E
  meta: false
  app: string | null
  name: string
  /** the app a preview's store runs, at its own mount */
  context?: { space: Space; app: App }
  graph: Graph
  now: () => number
}

/** The store an effect is run over, and the way to it. */
export type RelayedAt<E> = {
  env: E
  store: string
  space: Space
  app: App
  go: Go
  graph: Graph
}

/** What a host lends an app store's relayed effects. The parts few effects
 * need are asked for as one is run. */
export type RelayHost<E extends OperationsEnv> = {
  directory: (env: E) => Pick<Directory, 'appAt'>
  store: (env: E, space: Space, app: App) => Door
  /** an app's words over the platform's */
  vocab: (manifest: VocabDoc) => Vocab
  time: (env: E) => Clock | undefined
  /** what a plugin's effects are lent beside the store */
  loansOf: (plugin: string, at: RelayedStore<E>) => object
  operations: (env: E, of: AppAbout) => Promise<{
    operations: OperationsHost<E>
    sender: Parameters<typeof operationsOf>[1]['sender']
  }>
  /** a model's turn, and the app's commands it calls */
  turning: () => Promise<{
    commanding: ReturnType<typeof storeCommands<E>>
    models: StoreModels<E>['appModels']
  }>
  facing: () => Promise<(at: RelayedAt<E>) => Handlers>
  calling: () => Promise<(at: RelayedAt<E> & { claim?: Claim }) => Handlers>
  embedding: () => Promise<
    (env: E, at: { go: Go; space: Space; store: string }) => Handlers
  >
  blog?: (at: RelayedAt<E>, check: () => Promise<unknown>) => Promise<void>
  /** the keeper of every store's lexicon, where this host runs one */
  lexicon: (env: E) => Parameters<typeof telling>[0]['keeper']
}

let FACES = new Set(relayed['@yaks/face'])
let TURNS = new Set([...relayed['@yaks/session'], ...relayed['yak/models']])

let handlersOf = <E extends OperationsEnv>(
  at: RelayedStore<E>,
  loansOf: RelayHost<E>['loansOf'],
  stand: (tool: string) => Promise<unknown>,
): Handlers => {
  let lent = (plugin: string) => ({ store: at, ...loansOf(plugin, at) })
  return {
    ...operator(at, lent('@yaks/operator')),
    ...speech(at, lent('@yaks/speech')),
    ...selling(at, lent('@yaks/selling')),
    ...documents({ graph: at.graph } as Host, lent('@yaks/documents')),
    ...builders({ vocab: at.graph.vocab }, { image: SANDBOX_IMAGE, stand }),
    ...workflow({ vocab: at.graph.vocab }, loansOf('@yaks/workflow', at)),
  }
}

let CALLS = new Set(['call_ready', 'call_woken'])
let OPERATIONS = new Set(['fetch', 'shell', 'wait', 'stop', 'read', 'write'])

// Each operation records its answer as the store's own does.
let operating = async <E extends OperationsEnv>(
  host: RelayHost<E>,
  env: E,
  of: AppAbout,
  { space, app, door, graph }: {
    space: Space
    app: App
    door: Door
    graph: Graph
  },
): Promise<Handlers> => {
  let [{ operationsOf }, { operations: lent, sender }] = await Promise.all([
    import('@yaks/release/app-operations'),
    host.operations(env, of),
  ])
  let calls = callsOver(reaching(door))
  let turns = turnsOver(reaching(door))
  let operations = operationsOf(lent, {
    env,
    store: of.store,
    app: app.eid,
    // A process row says which session started it, which `/apply` would sign
    // over.
    graph: { ...graph, apply: turns.apply } as Graph,
    sender,
    caller: async (actor) => {
      let { person, level } = await calls.caller(actor)
      return { held: { space, app }, person, level: level as Caller['level'] }
    },
  })
  return Object.fromEntries(
    Object.entries(operations).map(([name, run]) => [
      name,
      answering(name, run),
    ]),
  )
}

let relays = <E extends OperationsEnv>(host: RelayHost<E>) =>
(
  env: E,
): Relays<AppAbout> => ({
  effectFor: async (of, effect, event, last, claim) => {
    let found = of.app ? await host.directory(env).appAt(of.app) : null
    if (!found) return {}
    if (
      effect == 'blog_publish' && (of.preview || of.store != found.app.store)
    ) return {}
    let { space } = found
    // The store that rang, which a preview's is not its app's.
    let branch = of.branch == null ? undefined : Number(of.branch)
    let app: App = { ...found.app, store: of.store, branch }

    let door = host.store(env, space, app)
    if (branch != null) {
      let view = JSON.parse(await declares(door, '/draft-runtime')) as
        | App
        | null
      if (!view || view.branch != branch || view.eid != app.eid) return {}
      app = { ...view, store: of.store, policy: app.policy }
      door = host.store(env, space, app)
    }
    // A preview runs its draft's code at its own mount, never the live app's.
    // Its name says so: what a ring said may be older than the preview.
    let draft = of.store.startsWith('preview/')
      ? (JSON.parse(await declares(door, '/expires')) as Expiry | null)
        ?.context
      : undefined
    if (draft) {
      app = {
        ...draft.app,
        store: of.store,
        policy: found.app.policy,
      }
      door = host.store(env, space, app)
    }
    // Its words are those the store that rang holds now, which a release's kept
    // declaration may lack.
    let turn = TURNS.has(effect)
      ? await Promise.all([
        declares(door, '/vocab'),
        declares(door, '/tools'),
      ])
        .then(([manifest, tools]) => ({
          manifest: JSON.parse(manifest) as VocabDoc,
          tools: readTools(tools),
        }))
      : undefined
    let graph = {
      ...graphOver(metaOf(door, KERNEL)),
      vocab: host.vocab(
        turn?.manifest ?? JSON.parse(await declares(door, '/vocab')),
      ),
    }
    let at = {
      env,
      meta: false,
      app: of.app,
      name: of.store,
      ...draft || branch != null ? { context: { space, app } } : {},
      graph: graph as unknown as Graph,
      now: () => host.time(env)?.now() ?? Date.now(),
    } as RelayedStore<E>
    // The tools a store registers are its own to know.
    let stand = (tool: string) =>
      door.consume(
        STAND,
        async (r) => {
          if (!r.ok) throw new Error(`no row for tool ${tool} (${r.status})`)
          await r.body?.cancel()
        },
        { method: 'POST', body: JSON.stringify({ tool }) },
        KERNEL,
      )
    let handlers: Handlers = turn
      ? await Promise.all([
        import('@yaks/session/model-effects'),
        host.turning(),
      ]).then(([{ forInvocation }, { commanding, models }]) => {
        let { turns, command } = commanding({
          env,
          space,
          app,
          go: reaching(door),
        })
        return forInvocation(() =>
          models({
            ...at,
            // A turn signs what it writes, which `/apply` would sign over.
            graph: {
              ...at.graph,
              address: turns.address,
              apply: turns.apply,
            },
            as: turns.as,
            command,
            commands: () => turn.tools,
            manifest: () => turn.manifest,
            broke: (what, error) =>
              void caught(error, { request: what, store: at.name }),
          })
        )
      })
      : branch != null && CALLS.has(effect)
      ? (await host.calling())({
        env,
        store: of.store,
        space,
        app,
        go: reaching(door),
        graph: at.graph,
        claim,
      })
      : branch != null
      ? {
        ...builders({ vocab: at.graph.vocab }, { image: SANDBOX_IMAGE, stand }),
        // The host's loan delivers no review for a store with a `context`.
        ...workflow(
          { vocab: at.graph.vocab },
          host.loansOf('@yaks/workflow', at),
        ),
      }
      : FACES.has(effect)
      ? (await host.facing())({
        env,
        store: of.store,
        space,
        app,
        go: reaching(door),
        graph: at.graph,
      })
      : CALLS.has(effect)
      ? (await host.calling())({
        env,
        store: of.store,
        space,
        app,
        go: reaching(door),
        graph: at.graph,
        claim,
      })
      : effect == 'embed_texts'
      ? (await host.embedding())(env, {
        go: reaching(door),
        space,
        store: of.store,
      })
      : effect == 'blog_publish' && host.blog && claim && graph.land
      ? {
        blog_publish: () =>
          host.blog!({
            env,
            store: of.store,
            space,
            app,
            go: reaching(door),
            graph: at.graph,
          }, () => graph.land!(claim, [])),
      }
      : effect == 'tell_lexicon'
      ? telling({
        words: lexiconOver(reaching(door)),
        keeper: host.lexicon(env),
      })
      : OPERATIONS.has(effect)
      ? await operating(host, env, of, { space, app, door, graph: at.graph })
      : handlersOf(at, host.loansOf, stand)
    // An app that declares a `metadata` of its own has none read for it.
    if (effect == 'metadata_extract' && !handlers[effect]) return {}
    return await relaying({
      handlers,
      tx: graph.tx as unknown as ReadTx,
      write: graph.apply,
      land: graph.land,
      waits,
      report: (error, effect) =>
        caught(error, { request: `effect ${effect}`, store: of.store }),
      clock: host.time(env),
    }).effect(effect, event, last, claim)
  },
})

/** An app store's relayed effects, done by this host. A store that holds no
 * app owes nobody. */
export let appRelay =
  <E extends OperationsEnv>(host: RelayHost<E>) => (env: E): Relays<AppAbout> =>
    readied(waits, relays(host)(env))
