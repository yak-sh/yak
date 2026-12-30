// The models an app's store runs: each provider a host's configs name, called
// on the platform's keys or the app's own connections, with its media kept in
// the app's files and its cost charged to the space.
import { type ArtifactStore, objectBlobs } from '@yaks/blob'
import {
  blobPrefix,
  receiptPrefix,
  referencePrefix,
} from '@yaks/blob/blob-prefix'
import { artifactStore } from '@yaks/blob/identify'
import { type Ledger, spending } from '@yaks/billing/model-spend'
import { vaulted, vaultOf } from '@yaks/connections/vault'
import type { Door } from '@yaks/durable-object/door'
import type { Config, Plug } from '@yaks/host/config'
import { edits, mode, writes } from '@yaks/member'
import { type Audience, audienceOf } from '@yaks/member/app-session-access'
import { whoseOf } from '@yaks/member/app-whose'
import {
  type Lent,
  type MediaReceipt,
  mediaReceipts,
  type Model,
  ModelError,
  type Native,
  type Price,
} from '@yaks/model'
import { repriced } from '@yaks/openrouter/refresh'
import { line } from '@yaks/query'
import {
  type Access,
  modelAccess as access,
  modelDoor,
} from '@yaks/model/model-routes'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { records } from '@yaks/secrets'
import type { Tool } from '@yaks/session'
import type { AppModels } from '@yaks/session/model-effects'
import { modelInputs } from '@yaks/session/model-inputs'
import { KERNEL, type Meta, metaOf } from '@yaks/store/meta'
import type { VocabDoc } from '@yaks/vocab'
import {
  background,
  caught,
  invocationKey,
  observer,
  outside,
} from '@yaks/workerd/defects'
import { visitorKey } from '@yaks/workerd/rate'
import type { Asked } from './api-answers.ts'
import type {
  AppInference,
  AppPlace,
  AsksAt,
  InferenceEnv,
} from './app-inference.ts'
import type { Providers } from './app-providers.ts'
import type { ProviderNames } from './provider-names.ts'

type ModelAsked = Parameters<typeof modelDoor>[1]

/** The store whose models these are. */
export type ModelsAt<E> =
  & AsksAt<E>
  & Pick<AppModels, 'as' | 'broke' | 'command' | 'commands'>
  & { meta: boolean }

/** What a host lends an app's models. Its directory, graph and ledger are
 * absent where the env reaches no stores. */
export type ModelsHost<E extends InferenceEnv> = {
  directory: (env: E) => Pick<Directory, 'appAt'> | undefined
  /** the directory's own graph, which keeps the catalogue and receipts */
  graph: (env: E) => Pick<Meta, 'query' | 'apply'> | undefined
  ledger: (env: E) => Ledger | undefined
  store: (env: E, at: AppPlace) => Door
  url: (env: E, at: AppPlace) => string
  /** refuse media a space has no room for */
  room: (env: E, space: Space) => Promise<void>
  outbound: (
    req: Request,
    env: E,
    grant: { app: string; level: 'owner'; person: null },
  ) => Promise<Response>
  /** the tools of a visitor's chat */
  visitorTools: (
    access: Audience,
    place: AppPlace & { root: string } | null,
    manifest: VocabDoc,
    run: AppModels['command'],
  ) => Tool[]
  /** a model charged to the app's space */
  accounted: (
    env: E,
    app: string,
    ...args: Parameters<AppModels['accounted']>
  ) => ReturnType<AppModels['accounted']>
  /** the synchronous door, charged to the app's space */
  metered: (
    env: E,
    app: string,
    rows: Parameters<ModelAsked['model']>[0],
    visitor?: string,
  ) => Native
  recover: (
    env: E,
    store: string,
    body: Parameters<ModelAsked['recovery']>[0],
  ) => ReturnType<ModelAsked['recovery']>
  keyed: <K extends object>(env: K) => Promise<K>
  keysOn: <K extends object>(env: K) => K
  lending: AppInference<E>['lending']
  names: Pick<ProviderNames, 'names' | 'planting' | 'plugged'>
  providers: Pick<
    Providers,
    'bare' | 'capped' | 'connection' | 'owned' | 'ownKey' | 'ready' | 'served'
  >
  serving: Config
  privateModels: Config
  images: { provider: string; models: string[] }[]
}

export type StoreModels<E> = {
  /** the models an app's store runs, none in the directory */
  appModels: (at: ModelsAt<E>) => AppModels | undefined
  /** why a caller may not ask the app's models, or null */
  modelAccess: (asked: Asked<E>) => Promise<Response | null>
  /** the app's own model API */
  modelRun: (asked: Asked<E>) => Promise<Response> | null
}

export let storeModelsOf = <E extends InferenceEnv>(
  host: ModelsHost<E>,
): StoreModels<E> => {
  let { images, keyed, keysOn, lending, privateModels, serving } = host
  let { names, planting, plugged } = host.names
  let { bare, capped, connection, owned, ownKey, ready, served } =
    host.providers

  // Where the media an app's models generate is kept: its own blobs, counted
  // among its space's files, which are asked for room before a model is paid.
  let artifacts = (at: ModelsAt<E>): ArtifactStore => {
    let kept = async () => {
      let found = at.context ??
        (await host.directory(at.env)?.appAt(at.app!) ?? null)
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
      { room: async () => host.room(at.env, (await kept()).space) },
    )
  }

  // The vault holds small app-scoped pointers; private object storage holds media.
  let receiptsFor = (at: ModelsAt<E>, graph = host.graph(at.env)) =>
    graph
      ? mediaReceipts(
        records<Partial<MediaReceipt>>(
          {
            apply: (bundles) => graph.apply(bundles, KERNEL),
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

  // How an app's model calls leave: those of the app's own providers through
  // its egress, which exchanges the sentinel of a connection the app uses for
  // its key on the way to the integration's hosts (nothing here reads or
  // records the key), and those of the platform's over its model transport.
  // One transport each per app, so what a provider keeps by transport (a
  // catalogue) is read once.
  let leaving = (env: E, app: string, own: boolean): typeof fetch => {
    let apps = transports.get(env) ?? new Map<string, typeof fetch>()
    transports.set(env, apps)
    let key = (own ? 'app:' : 'platform:') + app
    let send = apps.get(key)
    if (send) return send
    send = own
      ? (input, init) => {
        if (!host.directory(env)) {
          throw new ModelError('unbound', 'This app has no integration store')
        }
        return host.outbound(new Request(input, init), env, {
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
  let lent = (at: ModelsAt<E>) => (plug: Plug): Lent => {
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
      observe: observer(),
      clock: at.env.CLOCK,
    }
  }

  // The store's providers on the current platform credentials.
  let provided = (at: ModelsAt<E>, env: E): Record<string, Model> =>
    served(
      env,
      lent(at),
      at.context?.app.branch == null ? serving : {
        ...serving,
        plugins: serving.plugins?.filter((plug) => !bare(plug)),
      },
    )

  let appModels = (at: ModelsAt<E>): AppModels | undefined => {
    let { env, app } = at
    if (!app || at.meta) return
    let keys = keysOn(env)
    let directory = () => host.directory(env)
    let place = async () => at.context ?? await directory()?.appAt(app) ?? null
    let owns = new Map<string, Model>()
    return {
      app,
      graph: at.graph,
      as: at.as,
      command: at.command,
      visiting: async (row) => {
        let access = audienceOf(row)
        if (!access) return
        let found = await place()
        let served = found ? { ...found, root: host.url(env, found) } : null
        return host.visitorTools(access, served, at.manifest(), at.command)
      },
      whose: (transcript) => whoseOf(at, transcript),
      commands: at.commands,
      broke: at.broke,
      place,
      spending: () => {
        let ledger = host.ledger(env)
        return ledger && spending(ledger)
      },
      accounted: (...args) => host.accounted(env, app, ...args),
      receipts: { available: vaulted(env), get: () => receiptsFor(at) },
      contextItems: modelInputs({
        graph: at.graph,
        blobs: env.BLOBS,
        images: env.IMAGES,
        outside: outside(env.CLOCK),
        scope: async () => {
          let found = await place()
          return found ? blobPrefix(found.space, found.app) : undefined
        },
        photos: async () => {
          let found = await place()
          return found ? referencePrefix(found.space, found.app) : undefined
        },
      }),
      catalog: () =>
        host.graph(env)?.query('.model&?price&.limit=1000', {
          live: true,
          trusted: true,
        }) ?? Promise.resolve([]),
      reprice: async (model) => {
        let [row] = await host.graph(env)?.query(
          line`.entity.eid=${model.entity.eid}&.model&?price`,
          { trusted: true },
        ) ?? []
        await repriced(
          at.graph,
          model,
          row?.price as Price | undefined,
          env.CLOCK?.now() ?? Date.now(),
        )
      },
      providers: () => provided(at, keys),
      planting: () => planting(at.graph.read, at),
      first: () => names(env, serving)[0],
      capped: (name, privatePhoto) =>
        capped(keys, name, privatePhoto ? privateModels : serving),
      own: async (name) => {
        if (at.context?.app.branch != null) return
        let key = await ownKey(env, app, name)
        if (!key) return
        let id = name + '|' + key
        let model = owns.get(id)
        if (model) return model
        let { plug } = plugged(keys, serving).find((p) =>
          p.names.includes(name)
        )!
        model = served(keys, (p) => ({
          ...lent(at)(p),
          fetch: leaving(env, app, true),
          key: () => Promise.resolve(key),
        }), { plugins: [owned(plug, key)] })[name]
        owns.set(id, model)
        return model
      },
      privatePhoto: () => {
        if (!ready(keys, 'openai', privateModels)) {
          return Promise.reject(
            new ModelError(
              'provider',
              'Private photo processing is unavailable.',
            ),
          )
        }
        return Promise.resolve(served(keys, lent(at), privateModels).openai)
      },
      imageModels: (name) =>
        images.find((entry) => entry.provider == name)?.models ?? [],
      refresh: async () => {
        await keyed(env)
      },
      executor: (provider, model, confidential) =>
        at.context?.app.branch != null
          ? Promise.resolve(undefined)
          : lending(at, provider, model, { confidential }),
    }
  }

  let accessFor = (
    { env, space, app, who, refuse, json }: Asked<E>,
  ): Access => ({
    admitted: edits(mode(app.access), who.role),
    writer: writes(who.role),
    signedIn: !!who.person,
    manifest: () =>
      host.store(env, { space, app }).consume(
        '/vocab',
        (r) => r.json() as Promise<{ models?: unknown }>,
      ),
    refuse,
    json,
  })

  let modelAccess = (asked: Asked<E>): Promise<Response | null> =>
    access(accessFor(asked))

  let modelRun = (asked: Asked<E>): Promise<Response> | null => {
    let { env, req, path, space, app, who } = asked
    return modelDoor(path, {
      ...accessFor(asked),
      req,
      at: { space: space.slug, app: app.slug },
      bound: !!app.store,
      rows: () => {
        let graph = metaOf(host.store(env, { space, app }), KERNEL)
        return {
          read: (query) => graph.query(query, { trusted: true }),
          apply: graph.apply,
        }
      },
      failed: caught,
      recovery: (body) => host.recover(env, app.store!, body),
      model: async (rows) =>
        host.metered(
          await keyed(env),
          app.eid,
          rows,
          writes(who.role) ? undefined : visitorKey(who, req),
        ),
    })
  }

  return { appModels, modelAccess, modelRun }
}
