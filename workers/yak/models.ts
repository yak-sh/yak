// Bind the platform model facets to the Worker's native provider, egress,
// directory, media bucket and vault.
import type { ArtifactStore } from '@yaks/blob'
import { objectBlobs } from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'
import type { Plug } from '@yaks/host/config'
import {
  type Lent,
  type MediaReceipt,
  mediaReceipts,
  type Model,
  ModelError,
} from '@yaks/model'
import { records } from '@yaks/secrets'
import { spending } from '@yaks/billing/model-spend'
import {
  background,
  caught,
  invocationKey,
  observer,
  outside,
} from '@yaks/workerd/defects'
import { visitorKey } from '@yaks/workerd/rate'
import { edits, mode, writes } from '@yaks/member'
import { audienceOf } from '@yaks/member/app-session-access'
import { whoseOf } from '@yaks/member/app-whose'
import { blobPrefix, receiptPrefix } from '@yaks/blob/blob-prefix'
import type { AppModels } from '@yaks/session/model-effects'
import { chatTools } from '@yaks/operator/visitor-chat'
import {
  type Access,
  modelAccess as access,
  modelDoor,
} from '@yaks/model/model-routes'
import { modelInputs } from '@yaks/session/model-inputs'
import { vaulted, vaultOf } from '@yaks/connections/vault'
import { KERNEL, metaOf } from '@yaks/store/meta'
import type { Asked } from './apps.ts'
import { type Env } from './env.ts'
import { appStore, directoryOf, url } from './directory.ts'
import type { Stored } from './graph.ts'
import { images, privateModels, serving } from './config.ts'
import { metered } from './metered.ts'
import { accounted } from './meter.ts'
import { ledger } from './model-spend.ts'
import { lending } from './inference.ts'
import { outbound } from './outbound.ts'
import { names, planting, plugged } from './provider-names.ts'
import {
  bare,
  capped,
  connection,
  owned,
  ownKey,
  ready,
  served,
} from './providers.ts'
import { meta, storeOf } from './speaks.ts'
import { mediaRoom } from './usage.ts'
import { keyed, keysOn } from './platform-keys.ts'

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
    observe: observer(),
    clock: at.env.CLOCK,
  }
}

// The store's providers on the current platform credentials.
let provided = (at: Stored, env: Stored['env']): Record<string, Model> =>
  served(env, lent(at), serving)

export let appModels = (at: Stored): AppModels | undefined => {
  let { env, app } = at
  if (!app || at.meta) return
  let keys = keysOn(env)
  let directory = () => env.STORE ? directoryOf(env.STORE) : undefined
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
      let found = await directory()?.appAt(app)
      let served = found
        ? { ...found, root: url(found.space, found.app, env) }
        : null
      return chatTools(access, served, at.manifest(), at.command)
    },
    whose: (transcript) => whoseOf(at, transcript),
    commands: at.commands,
    broke: at.broke,
    place,
    spending: () =>
      env.STORE ? spending(ledger({ STORE: env.STORE })) : undefined,
    accounted: (...args) =>
      accounted(
        env,
        async (dir) => (await dir.appAt(app))?.space ?? null,
        ...args,
      ),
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
    }),
    catalog: () =>
      env.STORE
        ? meta({ STORE: env.STORE }).query('.model&?price&.limit=1000', {
          live: true,
          trusted: true,
        })
        : Promise.resolve([]),
    providers: () => provided(at, keys),
    planting: () => planting(at.graph.read, at),
    first: () => names(env, serving)[0],
    capped: (name, privatePhoto) =>
      capped(keys, name, privatePhoto ? privateModels : serving),
    own: async (name) => {
      let key = await ownKey(env, app, name)
      if (!key) return
      let id = name + '|' + key
      let model = owns.get(id)
      if (model) return model
      let { plug } = plugged(keys, serving).find((p) => p.names.includes(name))!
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
      lending(at, provider, model, { confidential }),
  }
}

let accessFor = ({ env, space, app, who, refuse, json }: Asked): Access => ({
  admitted: edits(mode(app.access), who.role),
  writer: writes(who.role),
  signedIn: !!who.person,
  manifest: () =>
    appStore(env.STORE, space, app, env).consume(
      '/vocab',
      (r) => r.json() as Promise<{ models?: unknown }>,
    ),
  refuse,
  json,
})

export let modelAccess = (asked: Asked): Promise<Response | null> =>
  access(accessFor(asked))

export let modelRun = (asked: Asked): Promise<Response> | null => {
  let { env, req, path, space, app, who } = asked
  return modelDoor(path, {
    ...accessFor(asked),
    req,
    at: { space: space.slug, app: app.slug },
    bound: !!app.store,
    rows: () => {
      let graph = metaOf(appStore(env.STORE, space, app, env), KERNEL)
      return {
        read: (query) => graph.query(query, { trusted: true }),
        apply: graph.apply,
      }
    },
    failed: caught,
    recovery: (body) =>
      storeOf(env.STORE, app.store!).consume(
        '/recover',
        (r) => Promise.resolve(r),
        { method: 'POST', body },
        KERNEL,
      ),
    model: async (rows) =>
      metered(
        await keyed(env),
        async (dir) => (await dir.appAt(app.eid))?.space ?? null,
        rows,
        writes(who.role) ? undefined : visitorKey(who, req),
      ),
  })
}
