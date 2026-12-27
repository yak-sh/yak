// The effects of an app's store this Worker runs for yak-upkeep and
// yak-steps (@yaks/directory/relay `Relays`): their handlers, over the door of the
// store that rang instead of inside it. The keys, the
// uploads and the Operators they need are here.
import type { Caller } from '@yaks/release/app-operations'
import { readTools } from '@yaks/connector/app-commands'
import type { VocabDoc } from '@yaks/vocab'
import { answering } from '@yaks/effects/invocation'
import { turnsOver } from '@yaks/session/turn-door'
import { callsOver } from '@yaks/tools/call-door'
import type { App, Space } from '@yaks/platform/directory-types'
import { effects as builders } from '@yaks/builders/effects'
import { STAND } from '@yaks/tools/stand'
import type { Relays } from '@yaks/directory/relay'
import { relaying } from '@yaks/directory/relay'
import { effects as documents } from '@yaks/documents/effects'
import type { Handlers } from '@yaks/effects'
import type { Graph, ReadTx } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { effects as operator } from '@yaks/operator/effects'
import type { AppAbout } from '@yaks/platform/app-letters'
import { relayed } from '@yaks/platform/app-steps'
import { SANDBOX_IMAGE } from '@yaks/platform/config'
import { effects as selling } from '@yaks/selling/effects'
import { effects as speech } from '@yaks/speech/effects'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { caught } from '@yaks/workerd/defects'
import { effects as workflow } from '@yaks/workflow/effects'
import { loansOf } from './app-loans.ts'
import { appStore, directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import type { Expiry } from '@yaks/store/store-expiry'
import { lexiconOf } from './lexicon.ts'
import { lexiconOver, telling } from '@yaks/directory/lexicon'
import type { Stored } from './graph.ts'
import { declares, graphOver, reaching } from '@yaks/store/store-graph'
import { appVocab } from './vocab.ts'
import { waits } from '@yaks/directory/maintenance'

let FACES = new Set(relayed['@yaks/face'])
let TURNS = new Set([...relayed['@yaks/session'], ...relayed['yak/models']])

let handlersOf = (
  at: Stored,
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
let operating = async (
  env: Env,
  of: AppAbout,
  { space, app, door, graph }: {
    space: Space
    app: App
    door: ReturnType<typeof appStore>
    graph: Graph
  },
): Promise<Handlers> => {
  let [{ operationsOf }, { operationsHost }, { appSender }] = await Promise.all(
    [
      import('@yaks/release/app-operations'),
      import('./app-operations.ts'),
      import('./metered.ts'),
    ],
  )
  let calls = callsOver(reaching(door))
  let turns = turnsOver(reaching(door))
  let operations = operationsOf(operationsHost, {
    env,
    store: of.store,
    app: app.eid,
    // A process row says which session started it, which `/apply` would sign
    // over.
    graph: { ...graph, apply: turns.apply } as Graph,
    sender: appSender(env, of),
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

/** An app store's relayed effects, done by this Worker. A store that holds no
 * app owes nobody. */
export let appRelay = (env: Env): Relays<AppAbout> => ({
  effectFor: async (of, effect, event, last, claim) => {
    let found = of.app ? await directoryOf(env.STORE).appAt(of.app) : null
    if (!found) return {}
    let { space } = found
    // The store that rang, which a preview's is not its app's.
    let app: App = { ...found.app, store: of.store }
    let door = appStore(env.STORE, space, app, env)
    // A preview runs its draft's code at its own mount, never the live app's.
    // Its name says so: what a ring said may be older than the preview.
    let draft = of.store.startsWith('preview/')
      ? (JSON.parse(await declares(door, '/expires')) as Expiry | null)?.context
      : undefined
    if (draft) {
      app = {
        ...draft.app,
        store: of.store,
        policy: found.app.policy,
      }
      door = appStore(env.STORE, space, app, env)
    }
    // Its words are those the store that rang holds now, which a release's kept
    // declaration may lack.
    let turn = TURNS.has(effect)
      ? await Promise.all([declares(door, '/vocab'), declares(door, '/tools')])
        .then(([manifest, tools]) => ({
          manifest: JSON.parse(manifest) as VocabDoc,
          tools: readTools(tools),
        }))
      : undefined
    let graph = {
      ...graphOver(metaOf(door, KERNEL)),
      vocab: appVocab(
        turn?.manifest ?? JSON.parse(await declares(door, '/vocab')),
      ),
    }
    let at = {
      env,
      meta: false,
      app: of.app,
      name: of.store,
      ...draft ? { context: { space, app } } : {},
      graph: graph as unknown as Graph,
      now: () => env.CLOCK?.now() ?? Date.now(),
    } as unknown as Stored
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
    let handlers = turn
      ? await Promise.all([
        import('@yaks/session/model-effects'),
        import('./app-command.ts'),
        import('./models.ts'),
      ]).then(([{ forInvocation }, { commanding }, { appModels }]) => {
        let { turns, command } = commanding({
          env,
          space,
          app,
          go: reaching(door),
        })
        return forInvocation(() =>
          appModels({
            ...at,
            // A turn signs what it writes, which `/apply` would sign over.
            graph: { ...at.graph, address: turns.address, apply: turns.apply },
            as: turns.as,
            command,
            commands: () => turn.tools,
            manifest: () => turn.manifest,
            broke: (what, error) =>
              void caught(error, { request: what, store: at.name }),
          })
        )
      })
      : FACES.has(effect)
      ? (await import('./faces.ts')).facing({
        env,
        store: of.store,
        space,
        app,
        go: reaching(door),
        graph: at.graph,
      })
      : CALLS.has(effect)
      ? (await import('./app-calls.ts')).calling({
        env,
        store: of.store,
        space,
        app,
        go: reaching(door),
        graph: at.graph,
        claim,
      })
      : effect == 'embed_texts'
      ? (await import('./embedding-work.ts')).embedding(env, {
        go: reaching(door),
        space,
        store: of.store,
      })
      : effect == 'tell_lexicon'
      ? telling({
        words: lexiconOver(reaching(door)),
        keeper: env.LEXICON ? () => lexiconOf(env.LEXICON!) : null,
      })
      : OPERATIONS.has(effect)
      ? await operating(env, of, { space, app, door, graph: at.graph })
      : handlersOf(at, stand)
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
      clock: env.CLOCK,
    }).effect(effect, event, last, claim)
  },
})
