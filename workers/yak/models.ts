// Providers lent to each app store; model offerings come from successful answers.
import { type Line, line, whole } from '@yaks/query'
import type { Handler, Handlers } from '@yaks/effects'
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid, identityEid } from '@yaks/graph/identity'
import {
  providerResolver,
  running,
  type Tool,
  type ToolContext,
} from '@yaks/session'
import { worded } from '@yaks/tools/result'
import { edits, mode, writes } from '@yaks/member'
import {
  billed,
  confirmed,
  type Lent,
  type Listed,
  type MediaReceipt,
  mediaReceipts,
  type Model,
  ModelError,
  modelResults,
  offers,
  type Price,
  type Withholds,
} from '@yaks/model'
import { records } from '@yaks/secrets'

import type { Plug } from '@yaks/host/config'
import type { VocabDoc } from '@yaks/vocab'
import { type ArtifactStore, objectBlobs } from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'
import { appStore, type Directory, directoryOf, url } from './directory.ts'
import { vaulted, vaultOf } from '@yaks/platform/vault'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import { storeOf } from './speaks.ts'
import { blobPrefix, receiptPrefix } from './blob-key.ts'
import { filled, schemaOf } from '@yaks/tools/declared'
import { accounted, countedMedia } from './meter.ts'
import { metered } from './metered.ts'
import { mediaRoom } from './usage.ts'
import type { Env } from './env.ts'
import { outbound } from './outbound.ts'
import { background, caught, invocationKey } from '@yaks/workerd/defects'
import type { Answer, Asked } from './apps.ts'
import type { Stored } from './graph.ts'
import { lending } from './inference.ts'
import { whoseOf } from './app-whose.ts'
import { modelInputs } from './model-inputs.ts'
import { sharing } from './shown.ts'
import { bare, capped, connection, owned, ownKey, served } from './providers.ts'
import { names, planting, plugged } from './provider-names.ts'
import { images, privateModels, serving } from './config.ts'
import { privateImages, privateImagesReady } from './private-images.ts'
import { audienceOf, chatTools } from '@yaks/platform/visitor-chat'
import { familyChoice } from '@yaks/platform/app-models'
import { visitorKey } from '@yaks/workerd/rate'
import { keyed } from './platform-keys.ts'

export let guess = (sent: unknown) =>
  Math.ceil(JSON.stringify(sent ?? '').length / 4)

// The input that asked for the turn a tool call belongs to. Its stamp
// distinguishes a signed-out browser from the app's own automation.
let turn = (ctx?: ToolContext) => {
  if (!ctx) return
  let source = (ctx.call.call as Comp | undefined)?.source
  let at = ctx.entries.findIndex((b) => b.entity.eid == source)
  let before = at < 0 ? ctx.entries : ctx.entries.slice(0, at + 1)
  return before.findLast((b) => b.using && !b.ask)
}

/**
 * The app's model commands. A worker command runs through the same caller
 * and floor checks as a recorded call. An apply template writes as the
 * person who asked for the turn, with the transcript as `created.via`.
 */
export let tooled = (at: Stored, workers = false): Tool[] =>
  Object.entries(at.commands()).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .filter(([, def]) => def.model && !!def.worker === workers).map((
      [name, def],
    ) => ({
      name,
      description: def.description,
      parameters: schemaOf(def),
      run: async (args, ctx) => {
        let asked = turn(ctx)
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

// The space an app's calls are counted against, read fresh each time it is
// asked (metered.ts `metered`).
let payer = (app: string) => async (dir: Directory) =>
  (await dir.appAt(app))?.space ?? null

// Where the media an app's models generate is kept: its own blobs, counted
// among its space's files, which are asked for room before a model is paid.
let artifacts = (at: Stored): ArtifactStore => {
  let kept = async () => {
    let found = at.context ??
      (at.env.STORE ? await directoryOf(at.env.STORE).appAt(at.app!) : null)
    if (!found || !at.env.BLOBS) {
      throw new ModelError('media_storage', 'This app has no blob store')
    }
    return { ...found, blobs: at.env.BLOBS }
  }
  return Object.assign(
    async (bytes: Uint8Array, mediaType: string) => {
      let { space, app, blobs } = await kept()
      return artifactStore(objectBlobs(blobs, blobPrefix(space, app)))(
        bytes,
        mediaType,
      )
    },
    { room: async () => mediaRoom(at.env as Env, (await kept()).space)() },
  )
}

// The vault holds small app-scoped pointers; private object storage holds media.
let receiptsFor = (at: Stored) =>
  at.env.STORE
    ? mediaReceipts(
      records<Partial<MediaReceipt>>(
        {
          apply: (bundles) =>
            meta({ STORE: at.env.STORE! }).apply(bundles, KERNEL),
        },
        vaultOf(at.env),
        'generated-media:' + (at.context?.app.store ?? at.app) + ':',
      ),
      at.env.BLOBS
        ? objectBlobs(
          at.env.BLOBS,
          at.context
            ? `${at.context.app.files}/receipts/`
            : receiptPrefix({ eid: at.app! }),
        )
        : undefined,
    )
    : undefined

// The transcript an ask was asked in.
let sessionOf = (ask: Bundle) => {
  let session = (ask.entry as Comp | undefined)?.session
  return typeof session == 'string' ? session : undefined
}

// A call with nothing to recover: no ask of that eid in this app, or an ask
// whose generation left no private receipt (it never reached the provider, or
// the provider never answered), is not found; a receipt that holds only part
// of the media is a conflict until its generation completes. The caller named
// the call and nothing of ours failed, so neither is reported.
let NOTHING: Record<string, number> = {
  media_missing: 404,
  media_incomplete: 409,
}

/** How the store's `/recover` door answers a call it has nothing to recover
 * for: the status, code and message, or nothing for a failure that is ours. */
export let unrecoverable = (e: unknown): [number, string, string] | null =>
  e instanceof ModelError && Object.hasOwn(NOTHING, e.code)
    ? [NOTHING[e.code], e.code, e.message]
    : null

/** Recover or account media on its original ask, without generation.
 * An attached recording needs no private receipt or additional download. */
export let recovering = async (at: Stored, call: string) => {
  let [ask] = await at.graph.get([call])
  if (!ask?.ask || !ask.entry || !at.app || !at.env.STORE) {
    throw new ModelError('media_missing', 'No original media ask in this app')
  }
  let found = at.context ?? await directoryOf(at.env.STORE).appAt(at.app)
  if (!found) throw new ModelError('unbound', 'No account bound to this call')
  let outputs = await at.graph.read(line`.output.source=${call}&.attachment&*`)
  let cost = ask.cost as { dollars?: number; reported?: boolean } | undefined
  if (outputs.length && cost?.dollars != null) {
    let using = (ask.using as Comp | undefined)?.provider
    let [provider] = typeof using == 'string' ? await at.graph.get([using]) : []
    let source = (provider?.provider as Comp | undefined)?.name
    if (!source && vaulted(at.env)) {
      source = (await receiptsFor(at)?.read(call))?.provider
    }
    await countedMedia(
      { STORE: at.env.STORE },
      found.space,
      call,
      cost.dollars,
      cost.reported ?? true,
      {
        ...typeof source == 'string' ? { source } : {},
        person: (await whoseOf(at, sessionOf(ask))).person,
      },
    )
    return outputs
  }
  let receipts = receiptsFor(at)
  let receipt = await receipts?.read(call)
  // A receipt that names no provider is from before receipts named one, when
  // only the first could make media.
  let provider = receipt?.provider ?? names(at.env, serving)[0]
  let model = provided(at, await keyed(at.env))[provider]
  if (!model?.recover) {
    throw new ModelError(
      'media_provider',
      'No delivery adapter for ' + provider,
    )
  }
  let reply = await model.recover!(call)
  let to = (ask.ask as Comp).to
  let [modelRow] = typeof to == 'string' ? await at.graph.get([to]) : []
  let charge = billed(reply, modelRow?.price as Price | undefined)
  if (!charge) {
    throw new ModelError('media_cost', 'No recording cost')
  }
  await countedMedia(
    { STORE: at.env.STORE },
    found.space,
    call,
    charge.dollars,
    charge.reported,
    { source: provider, person: (await whoseOf(at, sessionOf(ask))).person },
  )
  let session = (ask.entry as Comp).session
  let patches: Bundle[] = [{
    entity: ask.entity,
    cost: charge,
    attempt: { by: null },
    interrupted: null,
    failed: null,
  }]
  for (let artifact of reply.artifacts ?? []) {
    let eid = artifact.address
    patches.push({
      entity: { eid },
      artifact: {
        address: eid,
        media_type: artifact.media_type,
        size: artifact.size,
      },
    }, {
      entity: {
        eid: derivedEid('generated-media-output|' + call + '|' + artifact.call),
      },
      $was: { attachment: { artifact: null } },
      entry: { session },
      attachment: { artifact: eid, call: artifact.call },
      output: { source: call },
      content: { body: 'Recovered generated media: ' + eid },
    })
  }
  return at.graph.apply(patches, { trusted: true })
}

// Only editors can ask; the body names one original ask, never a prompt or URL.
export let recovery: Answer = async (
  { path, req, who, env, app, json, refuse },
) => {
  if (path != '/ai/recover') return null
  if (!writes(who.role)) return refuse()
  if (!app.store) return json(503, 'unbound')
  if (req.method != 'POST') return json(405, 'method_not_allowed')
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return json(400, 'bad_request')
  }
  if (
    !body || typeof body != 'object' || Object.keys(body).length != 1 ||
    !('call' in body) || typeof body.call != 'string'
  ) {
    return json(400, 'bad_request')
  }
  return storeOf(env.STORE, app.store).consume(
    '/recover',
    (r) => Promise.resolve(r),
    { method: 'POST', body: JSON.stringify(body) },
    KERNEL,
  )
}

// How an app's model calls leave: those of the app's own providers through
// its egress, which exchanges the sentinel of a connection the app uses for
// its key on the way to the integration's hosts (nothing here reads or
// records the key), and those of the platform's over its model transport.
// One transport each per app, so what a provider keeps by transport (a
// catalogue) is read once.
let leaving = (env: Stored['env'], app: string, own: boolean): typeof fetch => {
  let apps = transports.get(env) ?? new Map<string, typeof fetch>()
  transports.set(env, apps)
  let key = (own ? 'app:' : 'platform:') + app
  let send = apps.get(key)
  if (send) return send
  send = own
    ? (input, init) => {
      if (!env.STORE) {
        throw new ModelError('unbound', 'This app has no integration store')
      }
      return outbound(new Request(input, init), { ...env, STORE: env.STORE }, {
        app,
        level: 'owner',
        person: null,
      })
    }
    : (input, init) => (env.MODEL_FETCH ?? fetch)(input, init)
  apps.set(key, send)
  return send
}
let transports = new WeakMap<object, Map<string, typeof fetch>>()

// What an app's store lends each provider config.ts `serving` names: one
// named bare is the app's own, called on the app's connection to the
// integration it asks for, through its egress; any other is the platform's.
// Both are lent the app's media store and receipts.
let lent = (at: Stored) => (plug: Plug): Lent => {
  let own = bare(plug)
  return {
    fetch: leaving(at.env, at.app!, own),
    key: (integration) =>
      own
        ? connection(at.env, at.app!, integration)
        : Promise.resolve(undefined),
    refresh: () => Promise.resolve(undefined),
    store: artifacts(at),
    env: () => undefined,
    receipts: receiptsFor(at),
    hold: background,
    scope: invocationKey,
  }
}

// The store's providers on the current platform credentials.
let provided = (at: Stored, env: Stored['env']): Record<string, Model> =>
  served(env, lent(at), serving)

let modelRows = (graph: {
  read(query: Line): Bundle[] | Promise<Bundle[]>
  apply(bundles: Bundle[]): unknown
}) => ({
  price: async (name: string) => {
    let [row] = await graph.read(
      line`.entity.eid=${identityEid('model', [name])}&?price`,
    )
    return row?.price as Price | undefined
  },
  answered: async (provider: string, name: string, info: Listed) => {
    await graph.apply(
      confirmed(identityEid('provider', [provider]), name, info),
    )
  },
})

let transcripts = (at: Stored, app: string, env: Stored['env']): Handlers => {
  let price = async (name: string) => {
    let [row] = await at.graph.get([identityEid('model', [name])])
    return row?.price as Price | undefined
  }
  let metering = (name: string, model: Model, config = serving) =>
    accounted(
      at.env,
      payer(app),
      model,
      price,
      (req) => whoseOf(at, req.conversation),
      name,
      modelResults(at.graph),
      {
        // Private photos go on the customer projects' credentials only.
        theirs: config == serving ? () => theirs(name) : undefined,
        capped: capped(env, name, config),
      },
    )
  // Each provider on the app's own key, sent out through its egress.
  let owns = new Map<string, Model>()
  let theirs = async (name: string) => {
    let key = await ownKey(at.env, app, name)
    if (!key) return
    let held = owns.get(name + '|' + key)
    if (held) return held
    let { plug } = plugged(env, serving).find((p) => p.names.includes(name))!
    let model = served(env, (p) => ({
      ...lent(at)(p),
      fetch: leaving(at.env, app, true),
      key: () => Promise.resolve(key),
    }), { plugins: [owned(plug, key)] })[name]
    owns.set(name + '|' + key, model)
    return model
  }
  // Every build of the app runs its model calls in this store's isolate.
  let held = sharing()
  let models: Record<string, Model> = {}
  for (let [name, model] of Object.entries(provided(at, env))) {
    models[name] = held(metering(name, model))
  }
  let first = names(at.env, serving)[0]
  let choose = familyChoice(at.graph, {
    catalog: () =>
      at.env.STORE
        ? meta({ STORE: at.env.STORE }).query('.model&?price&.limit=1000', {
          live: true,
          trusted: true,
        })
        : Promise.resolve([]),
    media: async (provider) => {
      let model = models[provider]
      if (provider == 'vertex-ai') return await model?.list?.() ?? []
      let names = images.find((entry) => entry.provider == provider)?.models ??
        []
      return (await Promise.all(names.map((name) => model?.info?.(name))))
        .filter((info): info is Listed => !!info)
    },
  })
  let resolveModel = providerResolver(
    at.graph,
    models,
    undefined,
    (provider) => lending(at, provider, models[provider]),
  )
  // A private request is lent the hosted executor as any other is, so a
  // kernel deploy doesn't cut it off. Its frozen request names the originals
  // and holds none of their bytes: the executor reads them again as the call
  // runs, under each photo's own expiry and erasure (model-inputs.ts
  // `reread`). Give this provider the customer projects' credentials and
  // OpenAI's direct endpoint.
  let confidential = async (using: Comp | undefined, row: Bundle) => {
    if (!privateImagesReady(env)) {
      throw new ModelError(
        'provider',
        'Private photo processing is unavailable.',
      )
    }
    let { openai } = served(env, lent(at), privateModels)
    let model = metering('openai', openai, privateModels)
    let resolve = providerResolver(
      at.graph,
      { openai: model },
      undefined,
      (provider) => lending(at, provider, model, { confidential: true }),
    )
    let chosen = await resolve(using, row)
    return privateImages({ ...chosen, model: held(chosen.model) })
  }
  return running(at.graph, {
    holder: app,
    model: models[first],
    resolveModel: async (using, model, prior) => {
      // A turn may precede the app's first deploy. Provider identities are
      // needed to dispatch it; only a successful answer creates an offering.
      let rows = await planting(at.graph.read, { app, meta: at.meta, env })
      if (rows.length) await at.graph.apply(rows, { trusted: true })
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
    contextItems: modelInputs(at),
    toolSnapshot: async (_, session) => {
      let [row] = await at.graph.get([session], ['session_access'])
      let access = audienceOf(row)
      if (!access) return tooled(at)
      let place = env.STORE && await directoryOf(env.STORE).appAt(app)
      return chatTools(
        access,
        place ? { ...place, root: url(place.space, place.app, env) } : null,
        at.manifest(),
        at.command,
      )
    },
    // Calls into app code belong only to the turns that ask for them.
    named: () => tooled(at, true),
    report: (error, _, phase) => at.broke(`model ${phase}`, error),
  })
}

/** The store's model effects, metered against the app's space. The first
 * effect loads the platform keys before composing the runner. Every effect
 * uses the same overlay, so a Store alarm sees credential changes too. */
export let asking = (at: Stored): Handlers => {
  let { app, env, meta } = at
  if (meta || !app) return {}
  let run: Handlers | undefined
  return Object.fromEntries(
    ['session_input', 'session_run', 'session_resume', 'session_result']
      .map((name) => [name, async (...args: Parameters<Handler>) => {
        let keys = await keyed(env)
        run ??= transcripts(at, app, keys)
        return run[name](...args)
      }]),
  )
}

// How each way a model call fails is answered at the door: the allowance
// spent, the model busy, a model not offered here (no model by that name, or
// its license unaccepted), an input the model refuses, which is the caller's
// to correct, a host with no provider to lend, and a space whose files have
// no room for the media asked for.
let STATUS: Record<string, number> = {
  limit: 429,
  busy: 503,
  model: 400,
  bad_request: 400,
  unbound: 503,
  space_full: 413,
}

// What the door is posted: the model's name and its input, as its provider's
// own door takes them.
let posted = (
  body: string,
): { model: string; input: object; session_id?: string } | null => {
  try {
    let { model, input, session_id } = JSON.parse(body)
    return typeof model == 'string' && input && typeof input == 'object'
      ? {
        model,
        input,
        ...typeof session_id == 'string' && session_id ? { session_id } : {},
      }
      : null
  } catch {
    return null
  }
}

/** How `./api/ai/run` answers a call that threw: the status, code and message
 * for a refusal that is the caller's or the account's to hear, or nothing for
 * a failure that is ours (a break, answered 502). An input the model refuses
 * (`bad_request`) is 400, theirs to correct. */
export let refusal = (e: unknown): [number, string, string] | null =>
  e instanceof ModelError ? [STATUS[e.code] ?? 502, e.code, e.message] : null

/**
 * `./api/ai/run`: one call to a model through its provider's own door
 * (metered.ts `metered`, Workers AI's binding as config.ts `serving` names it),
 * answered with what the model said — what a page or the app's own worker asks
 * when it wants an answer back rather than a transcript (the worker's `ai`
 * binding posts here, dispatch.ts `shim`). Asked by whoever may ask the app's models for a
 * turn: its members, or, where its manifest says `"models": "open"`, anyone
 * who may write it. Metered like every call.
 * The input is the caller's, passed whole, so one the model refuses is
 * answered 400 as theirs to correct.
 */
export let modelAccess = async (
  { env, app, space, who, refuse, json }: Asked,
): Promise<Response | null> => {
  if (!edits(mode(app.access), who.role)) return refuse()
  if (!writes(who.role)) {
    let manifest = await appStore(env.STORE, space, app, env).consume(
      '/vocab',
      (r) => r.json() as Promise<VocabDoc>,
    )
    if (manifest.models != 'open') {
      return who.person
        ? json(
          403,
          'not_a_member',
          "only this app's members may ask its models — its owner can make " +
            'you an editor',
        )
        : refuse()
    }
  }
  return null
}

export let modelRun: Answer = async (
  { env, req, path, space, app, who, refuse, json },
) => {
  if (path != '/ai/run') return null
  if (req.method != 'POST') return json(405, 'method_not_allowed')
  let denied = await modelAccess({
    env,
    req,
    path,
    space,
    app,
    who,
    refuse,
    json,
  })
  if (denied) return denied
  let body = await req.text()
  let asked = posted(body)
  if (!asked) {
    return json(
      400,
      'bad_request',
      'post {"model": "<name>", "input": {…}}: the model, and what it is ' +
        'asked as its provider takes it',
    )
  }
  env = await keyed(env)
  let conversation = req.headers.get('x-session-affinity') || asked.session_id
  let graph = metaOf(appStore(env.STORE, space, app, env), KERNEL)
  try {
    let answer = await metered(
      env,
      payer(app.eid),
      modelRows({
        read: (query) => graph.query(query, { trusted: true }),
        apply: graph.apply,
      }),
      writes(who.role) ? undefined : visitorKey(who, req),
    ).run(
      asked.model,
      asked.input,
      conversation
        ? { extraHeaders: { 'x-session-affinity': conversation } }
        : undefined,
    )
    return answer instanceof Response ? answer : Response.json(answer)
  } catch (e) {
    let no = refusal(e)
    if (no) return json(...no)
    let why = e instanceof Error ? e.message : String(e)
    caught(e, {
      request: 'POST /api/ai/run',
      model: asked.model,
      space: space.slug,
      app: app.slug,
    })
    return json(502, 'model_failed', `${asked.model} did not answer: ${why}`)
  }
}
