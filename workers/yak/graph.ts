// The Store Durable Object: @yaks/directory's store object over what this
// Worker lends it. The class keeps the name `Store`, which wrangler's
// migration list holds (T-33807).
import { RULES } from '@yaks/admin/store-rules'
import { StoreObject } from '@yaks/directory/store-object'
import type { StoreLends } from '@yaks/directory/store-lends'
import type { ObjectState, Time } from '@yaks/durable-object/object-state'
import type { Load } from '@yaks/host'
import type { Rule } from '@yaks/store/mover'
import { socketStanding } from '@yaks/release/socket-standing'
import { bells, configOf } from './config.ts'
import { mourned } from './deaths.ts'
import { directoryDelivery } from './directory-delivery.ts'
import { fetch, stamp } from './directory.ts'
import { EMBEDDER, embedder } from './embedding.ts'
import type { Env } from './env.ts'
import { faceStore } from './faces.ts'
import type { Bindings } from './facets/store.ts'
import { formsOptions, signupHost } from './forms-host.ts'
import { load } from './load.ts'
import { appAddress, outgoing, platformPost, sendsFrom } from './mail-host.ts'
import { embeddings, metering } from './metered.ts'
import { noticing } from './notices.ts'
import { planting, providerRows } from './provider-names.ts'
import { borrowedDocs, homesOf, read, written } from './reach.ts'
import { storeWorkspace } from './sandbox.ts'
import { meta, storeOf } from './speaks.ts'
import { shapeOf } from './store-schema.ts'
import * as words from './vocab.ts'

// A module only some requests reach loads at its first use.
let lends: StoreLends<Env> = {
  package: 'workers/yak',
  configOf,
  shapeOf,
  words,
  planting,
  providerRows,
  workers: (env) =>
    Object.fromEntries(
      Object.entries(bells).flatMap(([name, bell]) =>
        env[bell] ? [[name, env[bell]]] : []
      ),
    ),
  storeOf,
  meta,
  fetch,
  stamp,
  delivery: directoryDelivery,
  reach: { homesOf, borrowedDocs, read, written },
  mourned,
  heard: async (env, space) =>
    (await import('./build-door.ts')).heard(env, space),
  appModels: async (at) => (await import('./models.ts')).appModels(at),
  embedding: EMBEDDER,
  embedder,
  embeddings,
  faces: faceStore,
  workspace: storeWorkspace,
  commandAt: async (env, ...asked) =>
    (await import('./app-command.ts')).commandAt(env, ...asked),
  storedTools: async (...asked) =>
    (await import('./package-tools.ts')).storedTools(...asked),
  formsOptions,
  signupHost,
  noticing,
  outgoing,
  platformPost,
  metering,
  account: async (env, space) =>
    (await import('./mail-arrivals.ts')).activeMailboxFor(env, space),
  appAddress,
  sendsFrom,
  personLines: (env) => ({
    spaceRows: async (...asked) =>
      (await import('./space-pages.ts')).spaceRows(env, ...asked),
    personRows: async (dir, person, line, recall) =>
      (await import('./side.ts'))
        .personRows(dir, person, line, env, { recall }),
    desk: async (dir) => (await import('./updates.ts')).updatesDesk(env, dir),
  }),
  present: async (env, said) =>
    (await import('./whereabouts.ts')).present(env, said),
  socketStanding: (host) =>
    socketStanding({
      ...host,
      screen: async (dir, eid) =>
        (await import('@yaks/operator/screen-pair')).screen(dir, eid),
    }),
  visitor: async (request, subs) =>
    (await import('@yaks/operator/visitor-stream')).streamChat(request, subs),
  noted: async (env, failure, at) =>
    (await import('./unseen.ts')).noted(failure, {
      ...at,
      env,
      entrypoint: 'subscribe',
    }),
}

/** One app's graph, or the directory's, as this Worker runs it. */
export class Store extends StoreObject<Env> {
  constructor(
    ctx: ObjectState,
    bind: Bindings = {},
    rules: Rule[] = RULES,
    time?: Time,
    facetLoad: Load = load,
  ) {
    // A deployed object is bound to everything `Env` names; a stand-in binds
    // what its operations need.
    super(ctx, bind as Env, rules, time, facetLoad)
  }

  protected override get lends(): StoreLends<Env> {
    return lends
  }
}
