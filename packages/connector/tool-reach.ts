// What a connector's tools reach for one caller: an app they were admitted to,
// a link that takes one upload, and a space's connections. A host lends its
// admission, its directory's connections and where uploads are kept.
import { blobPrefix } from '@yaks/blob/blob-prefix'
import {
  signUpload,
  UPLOAD_LIFETIME,
  UPLOAD_PATH,
} from '@yaks/blob/connector-upload'
import type { ConnectionReads } from '@yaks/connections/connection-reads'
import type {
  ConnectionRows,
  RowsEnv,
} from '@yaks/connections/connections-rows'
import type { Reach as Connecting } from '@yaks/connections/reach'
import { system } from '@yaks/fp'
import type { Comp, Graph } from '@yaks/graph'
import type { Admission, Admitting, AppTarget } from '@yaks/identity/admission'
import { type Caller, titling } from '@yaks/identity/session'
import { r2RawObjects } from '@yaks/platform/bucket'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { url as hostUrl } from '@yaks/platform/host'
import { mailbox } from '@yaks/platform/platform-helpers'
import type { AppAt, Reach } from '@yaks/platform/tool-reach'
import { line } from '@yaks/query'
import { signer } from '@yaks/secrets/signed'
import type { AppUploads } from '@yaks/serving/app-uploads'
import type { DeclarationEnv, Declarations } from '@yaks/store/declaration'
import { metaOf } from '@yaks/store/meta'
import { refuse, text } from '@yaks/tools/arguments'
import type { VocabDoc } from '@yaks/vocab'

/** What the reach reads of its host's settings. */
export type ToolReachEnv = RowsEnv & DeclarationEnv & {
  BLOBS: Parameters<typeof r2RawObjects>[0]
  CLOCK?: { now: () => number }
}

/** The caller a tool runs for. */
export type ToolReachCtx<E> = Admitting & { env: E; who?: Caller }

/** An app the caller was admitted to, as every package's tools take it. */
export type ReachedApp = AppAt & Awaited<ReturnType<Connecting['app']>>

/** What a host lends. */
export type ToolReachHost<E extends ToolReachEnv, C> =
  & Pick<Admission<C & Admitting>, 'inSpace'>
  & Pick<ConnectionReads<E>, 'ctxOf' | 'spaceConnections'>
  & Pick<ConnectionRows<E>, 'connectionsOf'>
  & Pick<AppUploads<E>, 'acceptsOf' | 'belowFloor' | 'uploaded'>
  & {
    publishing?: (ctx: C, target: AppTarget) => ReachedApp['publishing']
    declaration: Declarations<E>['declarationOf']
    /** an app's own words over the platform's */
    vocab: (words: VocabDoc) => Graph['vocab']
    /** connect the caller to a service another app offers */
    connectService: (
      env: E,
      dir: Directory,
      at: { space: Space; app: App },
      who: Who,
      service: string,
      operations: string[],
    ) => Promise<Comp>
  }

export type ToolReach<C> = {
  appAt: (ctx: C, target: AppTarget) => ReachedApp
  /** a link the caller may send one file to, dying with their credential */
  linking: (ctx: C, secret: string) => NonNullable<Reach['uploadLink']>
  /** every connection of the space a call names */
  everyConnection: (ctx: C) => Connecting['connections']['all']
}

/** The reach over what a host lends. */
export let toolReach = <E extends ToolReachEnv, C extends ToolReachCtx<E>>(
  host: ToolReachHost<E, C>,
): ToolReach<C> => {
  // An app the caller was admitted to, as a tool reaches it.
  let appAt = (
    ctx: C,
    target: AppTarget,
  ): ReachedApp => {
    let { space, app, who, store } = target
    let door = metaOf(store, vouched(who))
    // Rows wear the caller's name, which only a write has to read.
    let graph: typeof door = {
      ...door,
      apply: async (bundles, headers, opts) =>
        await door.apply(
          bundles,
          { ...await titling(ctx.dir, who.person), ...headers },
          opts,
        ),
    }
    return {
      space,
      app,
      who,
      graph,
      acting: host.ctxOf(ctx.env, who),
      offersService: async () =>
        Object.values((await host.declaration(ctx.env, space, app)).tools)
          .some((t) => t.service && t.discoverable !== false),
      connectService: async (service, operations) =>
        await host.connectService(
          ctx.env,
          ctx.dir,
          { space, app },
          who,
          service,
          operations,
        ),
      uploads: async () => {
        let denied = await host.belowFloor(ctx.env, space, app, who)
        if (denied) throw refuse('access', denied.message)
        let accepts = await host.acceptsOf(ctx.env, space, app)
        return (bytes, o) =>
          host.uploaded(ctx.env, space, app, graph, bytes, { ...o, accepts })
      },
      publishing: host.publishing?.(ctx, target),
      store,
      vocab: async () =>
        host.vocab((await host.declaration(ctx.env, space, app)).vocab),
      kept: () => ({
        objects: r2RawObjects(ctx.env.BLOBS),
        prefix: blobPrefix(space, app),
      }),
      outside: async () => ({
        mail: mailbox(space, app, ctx.env),
        connections: await host.spaceConnections(ctx.env, space, app),
      }),
    }
  }

  // A link the caller may send one file to, dying with their own credential.
  let linking =
    (ctx: C, secret: string): NonNullable<Reach['uploadLink']> =>
    async (ticket) => {
      let until = Math.min(
        (ctx.env.CLOCK ?? system).now() + UPLOAD_LIFETIME,
        (ctx.who?.until ?? Infinity) * 1000,
      )
      let token = await signUpload(signer(secret), {
        ...ticket,
        person: ctx.person,
        until,
      })
      return { url: hostUrl(ctx.env, UPLOAD_PATH), token, until }
    }

  // Every connection of the space a call names. The list is asked by the walk to
  // the space, its address or the caller's seats where the call names none,
  // beside admitting the caller, so both travel as one trip.
  let everyConnection =
    (ctx: C): Connecting['connections']['all'] => async (args) => {
      let admitted = host.inSpace(ctx, args)
      let view = await host.connectionsOf(
        ctx.env,
        admitted.then((a) => a.space),
        ctx.person,
        {
          dir: ctx.dir,
          catalog: false,
          deferSettlement: true,
          by: args.space == null
            ? line`.members_space.member.person=${ctx.person}`
            : line`.space.slug=${text(args.space, 'space')}`,
        },
      )
      let { space } = await admitted
      return { space, list: view.list, borrowed: view.borrowed }
    }

  return { appAt, linking, everyConnection }
}
