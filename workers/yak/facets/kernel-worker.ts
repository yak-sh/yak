import {
  beforeBackup,
  beforeDirectory,
  restoreHold,
} from '@yaks/directory/object-backup'
// The kernel's `./worker` facet (config.ts `worker`, @yaks/workerd
// `compose`): the classes wrangler.toml binds, the kernel's routes and the
// pipeline around them, the letter door, the build queue and the tracker's
// boundary. It is code still in workers/yak, named by path until each part
// moves to its package.
//
// Nothing here imports the code it runs (T-148770). Each class loads its own
// module when the runtime first calls it, and a module is evaluated when it is
// first imported: an isolate that wakes a Store evaluates the Store's code, one
// that answers a page from Site evaluates Site's, and neither the other's.
// The legacy module registry loads them (wrangler.toml, T-148980).
import { lentStore } from '@yaks/platform/hosted-children'
import { dispatchIn, incoming } from '@yaks/serving/app-outbound'
import { DurableObject, waitUntil, WorkerEntrypoint } from 'cloudflare:workers'
import { type Deferred, type WorkerFacet, workerUpgrade } from '@yaks/workerd'
import type { Calling } from '@yaks/store/door'
import { modelHost } from '@yaks/workers-ai/worker'
import { type Env, hasScriptBrowser, type Inbound } from '../env.ts'
import type { Lent } from '../kernel.ts'
import type { EntryCache } from '@yaks/workerd/cache'
import type { Assets } from '@yaks/platform/fingerprint'
import type { Conversion } from '@yaks/visits/platform-arrival'
import type { Batch } from '@yaks/cloudflare/build-events'
import type { Built } from '@yaks/query'
import type { Remake } from '../remake.ts'
import type { Bundle } from '@yaks/graph'
import type { Explanation } from '@yaks/tracker/resolution'

import {
  alarmLoadFailure,
  DURABLE,
  entered,
  instrumented,
  made,
  openFiles,
  shelved,
} from './object-runtime.ts'
import { objectHosts } from '@yaks/directory/object-hosts'
import { agentEnv, lending, scriptClasses } from './script-worker.ts'

// The bundle sets these from the same namespace owners as its bindings.
// An unbundled kernel still supplies both classes.
declare const YAK_EXTERNAL_STORE: boolean
declare const YAK_EXTERNAL_BUILDER: boolean

// What each deferred object answers: its class's own methods, every one of
// which the tracker wraps (defects-runtime.ts `instrument`, @yaks/tracker/instrument). index_test.ts
// holds each list to its class.
export let WIRE = ['roster', ...DURABLE] as const
export let PUBLIC_DIRECTORY = [
  'valid',
  'current',
  'publish',
  'publishes',
  'read',
  'kept',
  'begin',
  'revision',
  'finish',
  'settle',
  'put',
  'get',
  'regionalRead',
  'regionalPublish',
  'regionalInvalidate',
  ...DURABLE,
] as const
export let PURGER = ['purge', ...DURABLE] as const
export let OUTLAST = [
  'call',
  'invoke',
  'invokeOperator',
  'recoverOperator',
  'issue',
  'issued',
  'effect',
  'preparePreview',
  ...DURABLE,
] as const
export let LEXICON = ['admit', 'grow', 'put', 'forget', ...DURABLE] as const
export let CHATS = ['listen', 'stop', 'alarm', 'voice', 'voiced'] as const
export let REPL = ['run', 'once', 'stop', 'alarm'] as const

type BrowserRelayState = Parameters<
  typeof import('@yaks/browser/machine-relay').machineRelay
>[0]
type BrowserRelaySocket = ReturnType<BrowserRelayState['getWebSockets']>[number]

declare let WebSocketPair: { new (): { 0: WebSocket; 1: BrowserRelaySocket } }
declare let WebSocketRequestResponsePair: {
  new (request: string, response: string): object
}

export let classes: Record<string, Deferred> = {
  UploadPermissions: entered(
    DurableObject,
    ['fetch'],
    async (_ctx, env) => (await import('../files.ts')).permissions(env),
  ),
  BrowserMachine: entered(
    DurableObject,
    ['fetch', 'webSocketMessage', 'webSocketClose', 'webSocketError'],
    async (ctx) => {
      let state = ctx as BrowserRelayState & {
        setWebSocketAutoResponse(pair: object): void
      }
      state.setWebSocketAutoResponse(
        new WebSocketRequestResponsePair('ping', 'pong'),
      )
      let { machineRelay } = await import('@yaks/browser/machine-relay')
      let { caught } = await import('@yaks/workerd/defects')
      return machineRelay(
        ctx,
        (accept, protocol) => {
          let pair = new WebSocketPair()
          accept(pair[1])
          return new Response(null, {
            status: 101,
            webSocket: pair[0],
            headers: protocol
              ? { 'sec-websocket-protocol': protocol }
              : undefined,
          } as ResponseInit)
        },
        (error) => caught(error, { request: 'machine browser relay' }),
      )
    },
  ),
  ManagedBrowser: entered(
    DurableObject,
    ['start', 'act', 'fetch', 'revoke', 'consumeCode', 'forget', 'alarm'],
    async (ctx, env) =>
      (await import('../managed-browser.ts')).browserObject(
        ctx,
        env,
        workerUpgrade,
      ),
  ),
  ...typeof YAK_EXTERNAL_STORE != 'undefined' && YAK_EXTERNAL_STORE ? {} : {
    Store: {
      base: DurableObject,
      alarmLoadFailure,
      before: beforeDirectory(async () =>
        (await import('../directory-words.ts')).directoryWords
      ),
      methods: objectHosts.Store.methods,
      load: async () =>
        (await import('./store-worker.ts')).storeWorker().load(),
    },
  },
  ObjectAssets: entered(WorkerEntrypoint, ['fetch'], (_ctx, env) => ({
    fetch: async (req: Request) => {
      if (req.method == 'POST') {
        let { operatorRender } = await import('@yaks/operator/operator-render')
        let drawn = operatorRender(req)
        if (drawn) return drawn
        let { guideDoor } = await import('@yaks/connector/guide-door')
        let said = guideDoor(req, async (path) => {
          let { TEXT } = await import('../../../plugins/yaks-app/guide-text.ts')
          return TEXT[path]
        })
        if (said) return said
      }
      return env.ASSETS.fetch(req)
    },
  })),
  ReleaseAssets: entered(WorkerEntrypoint, ['fetch'], async (_ctx, env) => {
    let { archivedReleaseAsset } = await import('@yaks/web/release-assets')
    return { fetch: (req: Request) => archivedReleaseAsset(req, env.BLOBS) }
  }),
  // The object hosts bind this private entrypoint. App requests use fetch;
  // only the account operation supplies the kernel's upload credential.
  AppDispatch: {
    base: WorkerEntrypoint,
    methods: ['fetch', 'appAccount', 'liveCommits'],
    load: () =>
      Promise.resolve((_ctx: never, env: Env) => ({
        fetch: (req: Request) => dispatchIn(env.DISPATCH!, req),
        appAccount: async (req: Request) => {
          let [{ relayAppAccount }, { namespace }] = await Promise.all([
            import('@yaks/cloudflare/app-account'),
            import('@yaks/cloudflare/app-scripts'),
          ])
          return relayAppAccount(env, env.CF_WORKERS_TOKEN, namespace(env), req)
        },
        liveCommits: async () =>
          (await import('@yaks/directory/commit-place')).liveCommits(env),
      })),
  },
  // What yak-letters (letters/) hands each of the directory's letters to: the
  // keys and connections that send one stay in this Worker.
  Mail: entered(WorkerEntrypoint, ['send', 'once'], async (_ctx, env) => {
    let [{ handing }, { platformPost }] = await Promise.all([
      import('@yaks/mail/handed'),
      import('../mail-host.ts'),
    ])
    return handing(platformPost(env))
  }),
  // And each of the directory's texts.
  Texts: entered(WorkerEntrypoint, ['send', 'went'], async (_ctx, env) => {
    let [{ handing }, { phoneAt }, { Unsent }] = await Promise.all([
      import('@yaks/phone/handed'),
      import('../phones.ts'),
      import('@yaks/host/senders'),
    ])
    let phone = async () => {
      let found = await phoneAt(env)
      if (!found) throw new Unsent('waiting for a configured phone')
      return found
    }
    return handing({
      send: async (text) => await (await phone()).send(text),
      went: async (text, since) =>
        await (await phone()).went?.(text, since) ?? null,
    })
  }),
  // And each app store's letters, texts and notice links, sent and counted as
  // that app's.
  AppLetters: entered(
    WorkerEntrypoint,
    ['send', 'once', 'text', 'went', 'post', 'unsubscribes'],
    async (_ctx, env) => (await import('../metered.ts')).appLetters(env),
  ),
  // And each letter and chat message of a space's Operator.
  SpaceLetters: entered(
    WorkerEntrypoint,
    ['send', 'once', 'post'],
    async (_ctx, env) => (await import('../metered.ts')).spaceLetters(env),
  ),
  // What yak-build (build/) asks to make a release again: the keys a release
  // needs stay in this Worker.
  Remakes: entered(WorkerEntrypoint, ['remake'], (_ctx, env) => ({
    remake: async (job: Remake) =>
      (await import('../remake.ts')).answering(env, job),
  })),
  // What yak-upkeep (upkeep/) asks for: the phone companies, the vault, the
  // letters, the edge's purger and the Operators stay in this Worker.
  Upkeep: entered(
    WorkerEntrypoint,
    [
      'month',
      'release',
      'trials',
      'reading',
      'space',
      'numbers',
      'due',
      'collect',
      'swept',
      'step',
      'exclude',
      'purge',
      'reseated',
      'ownersLeft',
      'formed',
      'registered',
      'mourned',
      'withdrew',
      'closed',
      'effect',
      'effectFor',
    ],
    async (_ctx, env) => {
      let [
        { appUpkeep, backups, kills, pages, seats, trash, upkeep },
        { relayDoor },
      ] = await Promise.all([
        import('../upkeep.ts'),
        import('../relay-door.ts'),
      ])
      return {
        ...upkeep(env),
        ...trash(env),
        ...kills(env),
        ...backups(env),
        ...pages(env),
        ...seats(env),
        ...relayDoor(env),
        ...appUpkeep(env),
      }
    },
  ),
  // What yak-account (account/) asks for: the registrar, the zones, the
  // payments provider and the vault stay in this Worker.
  Account: entered(
    WorkerEntrypoint,
    ['domain', 'connection', 'bind', 'effect'],
    async (_ctx, env) => {
      let [{ domainWork }, { connectionWork }, { relayDoor }] = await Promise
        .all([
          import('../domain-work.ts'),
          import('../connection-work.ts'),
          import('../relay-door.ts'),
        ])
      return {
        ...domainWork(env),
        ...connectionWork(env),
        ...relayDoor(env),
      }
    },
  ),
  // What yak-model (model/) asks for: a space's Operator, its providers' keys,
  // its scripts' evaluator and its object's door are here.
  SpaceSteps: entered(
    WorkerEntrypoint,
    ['effectFor'],
    async (_ctx, env) =>
      (await import('../relay-door.ts')).spaceDoor(agentEnv(env)),
  ),
  // What yak-steps (steps/) asks for: an app's words, its Operator and its
  // store's door are here.
  Steps: entered(
    WorkerEntrypoint,
    ['effectFor'],
    async (_ctx, env) => (await import('../relay-door.ts')).relayDoor(env),
  ),
  Wire: {
    base: Object,
    methods: WIRE,
    load: async () =>
      made(
        await instrumented(import('../stream.ts').then((m) => m.Wire)),
      ),
  },
  ...typeof YAK_EXTERNAL_BUILDER != 'undefined' && YAK_EXTERNAL_BUILDER ? {} : {
    Builder: {
      base: DurableObject,
      before: beforeBackup,
      methods: objectHosts.Builder.methods,
      load: async () => (await import('./builder-worker.ts')).Builder.load(),
    },
  },
  // A person's page graph sockets (reach-door.ts `pageGraph`): the kernel
  // hands each tab's upgrade here, so no stateless invocation holds a socket
  // for the tab's life, which Cloudflare sheds.
  PageGraph: entered(
    DurableObject,
    ['fetch'],
    async (_ctx, env) => (await import('../reach-door.ts')).pageGraph(env),
  ),

  // Independent of yak/platform: only a missed directory deadline reads here
  // (public-directory.ts).
  PublicDirectory: {
    base: DurableObject,
    methods: PUBLIC_DIRECTORY,
    load: async () => {
      let { caught } = await import('@yaks/workerd/defects')
      let Class = await instrumented(
        import('@yaks/durable-object/public-directory').then((m) =>
          m.PublicDirectoryStore
        ),
      )
      return (ctx: never, env: Env) =>
        new Class(ctx, {
          clock: env.CLOCK,
          report: (e, entry) =>
            caught(e, { request: `public directory ${entry}` }),
        })
    },
  },
  // The one object every purge goes through (@yaks/workerd/purge `purge`):
  // Cloudflare keeps one purge budget for the whole account, so it is spent
  // in one place, and the tags owed while a purge waits for its token ride
  // with it. Staging is on the same account and has a Purger of its own, so
  // each spends its `PURGE_SHARE`.
  // Site's `purge` is called as a method of the binding, never through `call`
  // or `apply`: an RPC stub answers every property as a method of the far
  // side.
  Purger: {
    base: DurableObject,
    methods: PURGER,
    load: async () => {
      let { Purger } = await import('@yaks/workerd/purge')
      return (ctx: ConstructorParameters<typeof Purger>[0], env: Env) =>
        new Purger(ctx, env.SITE, env.PUBLIC_SITE, env.PURGE_SHARE)
    },
  },
  // A call that outlasts its caller (@yaks/connector/outlast-object): one
  // object per caller, tool and target, which finishes the call after the
  // door answered that it is still running.
  Outlast: entered(
    DurableObject,
    OUTLAST,
    async (ctx: never, env) => {
      let { outlastObject } = await import('./outlast-host.ts')
      return outlastObject(ctx, agentEnv(env))
    },
  ),
  // A bot listening on a chat platform's socket (chat.ts): yaks.app's own,
  // hearing each server a space added it to, or one a space brought.
  // One object per REPL, running each of its cells as its facet
  // (@yaks/code-mode/repl-object).
  Repl: entered(
    DurableObject,
    REPL,
    async (ctx: never, env) => {
      let [{ Repl }, { puppeteer }, { browseScript }] = await Promise.all([
        import('@yaks/code-mode/repl-object'),
        import('../script-browser.ts'),
        import('../script-spend.ts'),
      ])
      return new Repl<import('../script-spend.ts').ScriptBill>(
        ctx,
        env.LOADER!,
        lending(env),
        undefined,
        {
          browser: hasScriptBrowser(env) ? () => puppeteer(env) : undefined,
          browse: (bill, run) => browseScript(env, bill, run),
        },
      )
    },
  ),
  Chats: entered(
    DurableObject,
    CHATS,
    async (ctx: never, env) =>
      new (await import('../chat.ts')).Listening(ctx, env),
  ),
  // Every app store's lexicon (@yaks/store/lexicons): which stores a search could find
  // anything in, asked instead of the stores themselves.
  Lexicon: entered(
    DurableObject,
    LEXICON,
    async (ctx: never) =>
      new (await import('@yaks/store/lexicons')).LexiconStore(ctx),
  ),
  // Files uses the local Cache API: a miss reaches its handler immediately,
  // without Workers Cache's tier routing or per-key fill lock (T-1116).
  // The default entrypoint is the gateway: it runs on every request, because
  // the cache key does not include the hostname and every space is a
  // hostname. This one is addressed by the app's eid and answers bytes, so it
  // is safe to share and worth caching (@yaks/serving/kept). It is reached
  // only through the `FILES` service binding (env.ts).
  Files: entered(WorkerEntrypoint, ['fetch'], async (_ctx, env) => {
    let { stored } = await import('@yaks/workerd/cache')
    let { fetch } = await import('../files.ts')
    let { failing } = await import('@yaks/workerd/defects')
    return {
      fetch: (req: Request) =>
        stored(openFiles, req, (req) => fetch(req, env), {
          hold: waitUntil,
          failed: failing('Files cache'),
          clock: env.CLOCK,
        }),
    }
  }),
  // Only the gateway reaches this entrypoint, and only with canonical apex
  // paths and no caller credentials. Its cache holds the public listing
  // pages. `purge` is how a page leaves that cache (@yaks/workerd/purge): an
  // RPC, which the cache never answers, and the only place a purge of Site's
  // own cache can be made, since a purge reaches just the entrypoint that
  // calls it. Site is only ever bound where its cache is on (wrangler.toml),
  // so a purge with no cache to reach is a refusal to hear about.
  Site: entered(
    WorkerEntrypoint,
    ['fetch', 'purge', 'refresh', 'pack', 'job'],
    async (ctx: { cache?: EntryCache }, env) => ({
      fetch: async (req: Request) =>
        (await import('../site.ts')).fetch(req, env),
      purge: (await import('@yaks/workerd/cache')).purging(ctx.cache),
      refresh: async (app: string, source: string) => {
        if (
          await (await import('@yaks/release/stale')).stale(
            env,
            source,
          )
        ) {
          await (await import('../remake.ts')).ask(env, { app, source })
        }
      },
      // A page Site answered whose modules are not packed yet: packed here,
      // where the compiler is bound.
      pack: async (roots: string[], assets: Assets) =>
        (await import('@yaks/release/compiler')).packed(
          env,
          roots,
          assets,
        ),
    }),
  ),
  // The use receipt for a page yak-front answered from the edge. The wake
  // also serves earlier front deploys until they are replaced by the front
  // that reaches the Store directly.
  Uses: entered(WorkerEntrypoint, ['used', 'wake'], async (_ctx, env) => {
    let { scheduleUse } = await import('@yaks/directory/used')
    let { wake } = await import('@yaks/store/starting')
    let lent = lentStore(env)
    return {
      used: (eid: string) => scheduleUse(lent, eid, waitUntil),
      wake: (store: string) => wake(lent, store, waitUntil),
    }
  }),
  // What yak-front owes an ad network for a page it answered from the edge:
  // the conversion it saw (@yaks/visits/ads).
  Ads: entered(WorkerEntrypoint, ['told'], async (_ctx, env) => {
    let { told } = await import('@yaks/visits/ads')
    return { told: (c: Conversion) => told(env, c) }
  }),
  // An app's worker calling out (outbound.ts): the namespace's outbound
  // Worker, yak-out (outbound/), hands each fetch back here over HTTP with
  // the CALLER dispatch.ts said (@yaks/serving/app-outbound `outgoing`).
  // `send` is the JS RPC form a yak-out of an earlier release calls while
  // this Worker rolls out ahead of it.
  Outbound: entered(WorkerEntrypoint, ['send', 'fetch'], async (_ctx, env) => {
    let { fromApp } = await import('../outbound.ts')
    let send = (req: Request, caller: Calling) =>
      fromApp(
        req,
        env,
        caller,
        async (asked) =>
          (await import('../index.ts')).default.fetch(asked, env),
      )
    return { send, fetch: (req: Request) => incoming(req, send) }
  }),
  ...scriptClasses(),
  // A sandbox container's calls to this platform and its spaces, handed here
  // over HTTP by yak-sandbox (@yaks/sandbox/workbench-object), which holds the container
  // but not the secret its placeholder is swapped with (sandbox.ts
  // `swapped`). `send` is the JS RPC form an earlier yak-sandbox calls.
  SandboxOutbound: entered(
    WorkerEntrypoint,
    ['send', 'fetch', 'fault', 'spent'],
    async (_ctx, env) => {
      let { swapped } = await import('../sandbox.ts')
      let { caught } = await import('@yaks/workerd/defects')
      let { apex } = await import('@yaks/platform/host')
      let send = async (req: Request, container: string) => {
        let { hostname } = new URL(req.url), at = apex(env)
        if (hostname == at || hostname.endsWith('.' + at)) {
          return await swapped(env, container, req)
        }
        let { boxed } = await import('../machine-link.ts')
        return await boxed(env, container, req)
      }
      return {
        send,
        fetch: (req: Request) => incoming(req, send),
        fault: (message: string, container: string) => {
          caught(new Error(message), {
            request: 'workbench snapshot',
            container,
          })
        },
        spent: async (space: string, seconds: number) => {
          let { countedSpend } = await import('../meter.ts')
          await countedSpend(env, { eid: space }, 0, seconds)
        },
      }
    },
  ),
  // The tracker's private KERNEL binding.
  Reruns: entered(
    WorkerEntrypoint,
    ['repair', 'repairing', 'rerun', 'trials'],
    async (_ctx, env) => {
      let [{ reruns }, { directoryOf }, { kernelOf }] = await Promise.all([
        import('@yaks/operator/operator-rerun'),
        import('../directory.ts'),
        import('../build-door.ts'),
      ])
      return {
        repair: async (scope: string, rows: Bundle[]) =>
          (await import('../unseen.ts')).repairs(env, scope, rows),
        repairing: async (space: string, app: string, open: boolean) => {
          let at = await directoryOf(env.STORE).at(space)
          if (!at || at.trashed) return
          await (await import('../unseen.ts')).repairing(env, space, app, open)
        },
        rerun: (
          space: string,
          faults: string[],
          bug: string,
          said?: Explanation,
        ) =>
          reruns(
            directoryOf(env.STORE),
            (space) => kernelOf(env, space),
            space,
            { faults, bug, said },
          ),
        trials: async (now: number) => {
          let [
            { directory, fetch },
            { bound },
            { tallyLines, trialsSince },
          ] = await Promise.all([
            import('../directory.ts'),
            import('../env.ts'),
            import('@yaks/billing/trial'),
          ])
          let since = new Date(now - 86_400_000).toISOString()
          let t = await trialsSince(
            directory(bound(env.DIRECTORY, fetch, env)),
            Date.parse(since),
            now,
          )
          return [`## yaks.app trials\n\n${tallyLines(t, since).join('\n')}`]
        },
      }
    },
  ),
  ModelHost: modelHost(
    WorkerEntrypoint,
    async (env: Env) =>
      (await import('../inference.ts')).calledBack(shelved(env)),
  ),
}

// The kernel (kernel.ts `kernel`): its hostname pipeline around the apex's
// routes and a space's, and the letter door, loaded on the first request.
// Each env is given the agents' code evaluator once.
let agented = new WeakMap<object, Env>()
let kernel = async (env: Env) => {
  let k = await import('../kernel.ts')
  if (!agented.has(env)) agented.set(env, agentEnv(env))
  return { k, env: agented.get(env)! }
}

export let wrap: WorkerFacet['wrap'] = (_options, env) => async (req, next) => {
  let { k, env: e } = await kernel(env as Env)
  return k.wrap(req, e, next)
}

export let routes: WorkerFacet['routes'] = (_options, env) =>
  (['atApex', 'atSpace'] as const).map((part) => ({
    method: '*',
    path: '*',
    handle: async (req: Request) => {
      let { k, env: e } = await kernel(env as Env)
      return k[part](req, e)
    },
  }))

export let email: WorkerFacet['email'] =
  (_options, env) => async (message: Inbound, ctx: Lent) => {
    let { k, env: e } = await kernel(env as Env)
    return k.email(message, e, ctx)
  }

// Workers Builds telling us how a build of this Worker ended.
export let queue: WorkerFacet['queue'] =
  (_options, bound) => async (batch: Batch) => {
    let env = bound as Env
    let [{ builds }, { kernelStarted }, { meta }, { KERNEL }] = await Promise
      .all([
        import('@yaks/cloudflare/build-events'),
        import('@yaks/release/kernel-started'),
        import('../speaks.ts'),
        import('@yaks/store/meta'),
      ])
    let dir = meta(env)
    let query = (q: Built) => dir.query(q)
    await builds(batch, env, {
      rows: { query, write: (bundles) => dir.apply(bundles, KERNEL) },
      started: () => kernelStarted(lentStore(env), query),
    })
  }

export let hold: WorkerFacet['hold'] = restoreHold

export let entry: WorkerFacet['entry'] = async () =>
  (await import('../defects-runtime.ts')).entry
