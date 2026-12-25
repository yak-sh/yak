// The operations an app's calls and matches owe: a request sent out, and work in
// the app's workspace. The app's store makes them for itself, and the kernel
// for a store that leaves them to yak-steps (@yaks/directory/relay); either way the
// store says who the caller is.
import { bodyOf } from '@yaks/blob'
import type { Operation } from '@yaks/effects/invocation'
import { fetchEffect } from '@yaks/egress/effects'
import type { Actor, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { workspaceEffects } from '@yaks/machine/effects'
import { recordedWorkspace } from '@yaks/machine/recorded'
import { mailRequest } from '@yaks/mail/mail-request'
import { writes as mayWrite } from '@yaks/member'
import type { App, Space } from '@yaks/platform/directory-types'
import { GRANT } from '@yaks/platform/routes'
import type { Line } from '@yaks/query'
import type { outbounds } from '@yaks/serving/outbound'
import type { AppUploads } from '@yaks/serving/app-uploads'
import { owning } from './app-worker-grant.ts'
import { mailbox, url as appUrl } from '@yaks/directory/directory'
import type { Host as Site } from '@yaks/platform/host'
import type { workbenches } from '@yaks/sandbox/workbench'

type Level = Parameters<typeof mayWrite>[0]

/** Who asked, where their app is, and the level they hold there. */
export type Caller = {
  held: { space: Space; app: App }
  person: string | null
  level: Level
}

type Workspace = ReturnType<typeof workbenches<Space>>['storeWorkspace']

/** The settings an app's operations read. */
export type OperationsEnv = Site & Parameters<Workspace>[0] & {
  SESSION_SECRET?: string
  BLOBS?: unknown
}

/** What a host lends its apps' operations. */
export type OperationsHost<E extends OperationsEnv> = {
  /** send an app's request out, or to `own` where it is for the app itself */
  fromApp: ReturnType<typeof outbounds<E>>['fromApp']
  /** keep a fetched file as the app's upload */
  filed: AppUploads<E>['filed']
  /** run code in the app's workspace */
  workspace: Workspace
  /** answer a request to one of the host's own apps */
  serve: (env: E, req: Request) => Promise<Response>
}

/** The operations of `app`, by name. */
export let operationsOf = <E extends OperationsEnv>(
  host: OperationsHost<E>,
  { env, store, app, graph, sender, caller, artifacts }: {
    env: E
    /** the name of the store that owes them */
    store: string
    app: string
    /** the store's graph, each write the platform's own */
    graph: Graph
    /** sends the app's letters, counted to its space */
    sender: Parameters<typeof mailRequest>[2]
    caller: (actor: Actor | undefined) => Promise<Caller>
    /** keeps a file fetched where no bucket is bound */
    artifacts?: Parameters<typeof fetchEffect>[1]
  },
): Record<string, Operation> => ({
  fetch: async (args, context) => {
    let { actor, id } = context
    let { held, person, level } = await caller(actor)
    let { space, app: target } = held
    let base = appUrl(space, target, env)
    let mail = new URL('api/mail/send', base).href
    let fetch = fetchEffect(
      async (req) => {
        if (req.url == mail) {
          if (!mayWrite(level)) {
            throw new Refused('Sending mail requires an app editor.')
          }
          return mailRequest(req, mailbox(space, target, env), sender, id)
        }
        return await host.fromApp(
          req,
          env,
          { app, person, level },
          async (asked) => {
            if (!mayWrite(level)) {
              throw new Refused('Calling as the app requires an app editor.')
            }
            let api = new URL('api/', base)
            let at = new URL(asked.url)
            if (
              env.SESSION_SECRET && at.origin == api.origin &&
              at.pathname.startsWith(api.pathname) &&
              !asked.headers.has(GRANT)
            ) {
              let headers = new Headers(asked.headers)
              headers.set(
                GRANT,
                await owning(env.SESSION_SECRET, store, target),
              )
              asked = new Request(asked, { headers })
            }
            return host.serve(env, asked)
          },
        )
      },
      env.BLOBS
        ? async (response, limit) => {
          let file = await host.filed(
            env,
            space,
            target,
            { query: async (line) => await graph.read(line as Line) },
            bodyOf(response),
            response.headers.get('content-type') ?? 'application/octet-stream',
            '',
            undefined,
            { limit },
          )
          await graph.apply(file.bundles, { trusted: true })
          return {
            blob: file.sha,
            size: file.bytes,
            url: new URL('api/blob/' + file.path, base).href,
          }
        }
        : artifacts!,
    )
    return await fetch(args, context)
  },
  ...workspaceEffects(graph, async (workspace, actor, run) => {
    let { held, level } = await caller(actor)
    if (!mayWrite(level)) {
      throw new Refused('Workspace access requires an app editor.')
    }
    let [row] = await graph.get([workspace], ['workspace', 'released'])
    if (!row?.workspace || row.released) {
      throw new Refused('Workspace is unavailable.')
    }
    return await host.workspace(
      env,
      held.space,
      app,
      (port) => run(recordedWorkspace(graph, workspace, port)),
    )
  }),
})
