// Run app model turns through the ordinary session effects and bill them to
// the owning space. The host lends provider connections and its store doors.
import type { Handler, Handlers } from '@yaks/effects'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { whole } from '@yaks/query'
import {
  type Deps,
  providerResolver,
  running,
  type Tool,
  type ToolContext,
} from './mod.ts'
import {
  type Listed,
  type MediaReceipts,
  type Model,
  modelResults,
  offers,
  type Price,
  type Withholds,
} from '@yaks/model'
import { worded } from '@yaks/tools/result'
import {
  checkOf,
  filled,
  schemaOf,
  type ToolDef,
  type Tools,
} from '@yaks/tools/declared'
import type { Metered, Spending, Whose } from '@yaks/model/space-spending'
import { familyChoice } from '@yaks/model/app-models'
import { privateImages } from '@yaks/session/private-model-images'
import { sharing } from './shown.ts'
import { maintenance } from '@yaks/effects'

export type AppModels = {
  app: string
  /** who holds a transcript's lease while its turn runs (default the app): a
   * host that is one of several running them names itself */
  holder?: string
  graph: Graph
  commands: () => Tools
  command: (
    name: string,
    def: ToolDef,
    call: Bundle,
    input: Bundle,
  ) => Promise<Bundle[]>
  /** the tools of a visitor's chat, where the transcript is one */
  visiting: (transcript?: Bundle) => Promise<Tool[] | undefined>
  /** who a call on `transcript` is for */
  whose: (transcript?: string) => Promise<Whose>
  as: (who: string | null, bundles: Bundle[], via?: string) => Promise<Bundle[]>
  broke: (what: string, error: unknown) => void
  contextItems: NonNullable<Deps['contextItems']>
  /** the space that pays for this app's calls */
  place: () => Promise<{ space: { eid: string } } | null>
  spending: () => Pick<Spending, 'counted'> | undefined
  /** a model spent from that space's budget */
  accounted: Metered
  receipts: { available: boolean; get: () => MediaReceipts | undefined }
  catalog: () => Promise<Bundle[]>
  /** bring the app's row of a model to the catalogue's price */
  reprice: (model: Bundle) => Promise<void>
  providers: () => Record<string, Model>
  planting: () => Bundle[] | Promise<Bundle[]>
  first: () => string
  capped: (provider: string, privatePhoto: boolean) => boolean
  own: (provider: string) => Promise<Model | undefined>
  privatePhoto: () => Promise<Model>
  imageModels: (provider: string) => string[]
  refresh: () => Promise<void>
  executor: (
    provider: string,
    model?: Model,
    privatePhoto?: boolean,
  ) => ReturnType<NonNullable<Parameters<typeof providerResolver>[3]>>
}

// The input that asked for the turn a tool call belongs to. Its stamp
// distinguishes a signed-out browser from the app's own automation.
let turn = async (ctx?: ToolContext) => {
  if (!ctx) return
  let source = (ctx.call.call as Comp | undefined)?.source
  let entries = await ctx.entries()
  let at = entries.findIndex((b) => b.entity.eid == source)
  let before = at < 0 ? entries : entries.slice(0, at + 1)
  return before.findLast((b) => b.using && !b.ask)
}

/**
 * The app's model commands. A worker command runs through the same caller
 * and floor checks as a recorded call. An apply template writes as the
 * person who asked for the turn, with the transcript as `created.via`.
 */
export let tooled = (at: AppModels, workers = false): Tool[] =>
  Object.entries(at.commands()).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .filter(([, def]) => def.model && !!def.worker === workers).map((
      [name, def],
    ) => ({
      name,
      description: def.description,
      parameters: schemaOf(def),
      run: async (args, ctx) => {
        let asked = await turn(ctx)
        if (def.worker) {
          if (!ctx || !asked) throw Error('A worker call requires a turn.')
          return worded(await at.command(name, def, ctx.call, asked))
        }
        let act = filled(def, args, { session: ctx?.session })
        // The command's own declared line, its arguments filled in by
        // @yaks/tools `filled`: the app wrote it whole.
        if (act.query != null) {
          return worded(await at.graph.read(whole(act.query)))
        }
        // The app's own word on the write comes first; its refusal is the
        // model's answer, in the same turn.
        let check = checkOf(def)
        if (check) {
          if (!ctx || !asked) throw Error('A worker call requires a turn.')
          await at.command(name, check, ctx.call, asked)
        }
        let bundles = Array.isArray(act.apply) ? act.apply : [act.apply]
        let by = (asked?.created as Comp | undefined)?.by
        return worded(
          await at.as(
            typeof by == 'string' ? by : null,
            bundles as Bundle[],
            ctx?.session,
          ),
        )
      },
    }))

let transcripts = (at: AppModels, app: string): Handlers => {
  let price = async (name: string) => {
    let [row] = await at.graph.get([identityEid('model', [name])])
    return row?.price as Price | undefined
  }
  let metering = (name: string, model: Model, privatePhoto = false) =>
    at.accounted(
      model,
      price,
      (req) => at.whose(req.conversation),
      name,
      modelResults(at.graph),
      {
        theirs: privatePhoto ? undefined : () => at.own(name),
        capped: at.capped(name, privatePhoto),
      },
    )
  let held = sharing()
  let models: Record<string, Model> = {}
  for (let [name, model] of Object.entries(at.providers())) {
    models[name] = held(metering(name, model))
  }
  let first = at.first()
  let choose = familyChoice(at.graph, {
    catalog: at.catalog,
    media: async (provider) => {
      let model = models[provider]
      if (provider == 'vertex-ai') return await model?.list?.() ?? []
      return (await Promise.all(
        at.imageModels(provider).map((name) => model?.info?.(name)),
      ))
        .filter((info): info is Listed => !!info)
    },
  })
  let resolveModel = providerResolver(
    at.graph,
    models,
    undefined,
    (provider) => at.executor(provider, models[provider]),
  )
  // A private request is lent the hosted executor as any other is, so a
  // kernel deploy doesn't cut it off. Its frozen request names the originals
  // and holds none of their bytes: the executor reads them again as the call
  // runs, under each photo's own expiry and erasure (model-inputs.ts
  // `reread`). Give this provider the customer projects' credentials and
  // OpenAI's direct endpoint.
  let confidential = async (using: Comp | undefined, row: Bundle) => {
    let model = metering('openai', await at.privatePhoto(), true)
    let resolve = providerResolver(
      at.graph,
      { openai: model },
      undefined,
      (provider) => at.executor(provider, model, true),
    )
    let chosen = await resolve(using, row)
    return privateImages({ ...chosen, model: held(chosen.model) })
  }
  return running(at.graph, {
    holder: at.holder ?? app,
    // A call an earlier holder left unanswered is the app's still: the lease
    // keeps two from running one transcript.
    owner: app,
    model: models[first],
    resolveModel: async (using, model, prior) => {
      // A turn may precede the app's first deploy. Provider identities are
      // needed to dispatch it; only a successful answer creates an offering.
      await install(at)
      // Existing photo conversations and builders persist this field.
      let resolve = using?.zdr === true ? confidential : resolveModel
      let selection = await choose(using, model, prior)
      if (selection) {
        let { provider, row, listing } = selection
        return {
          ...await resolve({ ...using, provider }, row),
          selection: { row, listing },
        }
      }
      await at.reprice(model)
      // A model no row says the provider of is asked of the first.
      if (
        !using?.provider &&
        !(await offers(at.graph, model.entity.eid, models)).length
      ) using = { ...using, provider: identityEid('provider', [first]) }
      return resolve(using, model)
    },
    // This store owns every model turn in its app. There is no other host
    // to wait for: an unresolved selection must reach the runner's refusal.
    answers: () => Promise.resolve(true),
    tools: [],
    withholds: async (session) => {
      let [row] = await at.graph.get([session], ['withholds'])
      return row?.withholds as Withholds | undefined
    },
    contextItems: at.contextItems,
    toolSnapshot: async (_, session) => {
      let [row] = await at.graph.get([session], ['session_access'])
      return await at.visiting(row) ?? tooled(at)
    },
    // Calls into app code belong only to the turns that ask for them.
    named: () => tooled(at, true),
    report: (error, _, phase) => at.broke(`model ${phase}`, error),
  })
}

let install = async (at: AppModels) => {
  let bundles = await at.planting()
  if (bundles.length) await at.graph.apply(bundles, { trusted: true })
}

/** The option these effects are bound with. */
export type Options = {
  store: {
    appModels?: () => AppModels | undefined | Promise<AppModels | undefined>
  }
}

/** Bind the model effects to one relay invocation's transcript lease. */
export let forInvocation = (
  appModels: () => AppModels | undefined,
): Handlers => {
  let holder = crypto.randomUUID()
  return effects(null, {
    store: {
      appModels: () => {
        let models = appModels()
        return models && { ...models, holder }
      },
    },
  })
}

/** An app store without a provider host owes no model effects. */
export let effects = (_host: unknown, { store }: Options): Handlers => {
  let models = store.appModels
  if (!models) return {}
  let run: Handlers | undefined
  let turn = (name: string): Handler => async (...args) => {
    let at = await models()
    if (!at) return
    await at.refresh()
    run ??= transcripts(at, at.app)
    return run[name](...args)
  }
  return {
    models_install: maintenance(async () => {
      let at = await models()
      if (at) await install(at)
    }),
    session_input: turn('session_input'),
    session_run: turn('session_run'),
    session_resume: turn('session_resume'),
    session_result: turn('session_result'),
  }
}
