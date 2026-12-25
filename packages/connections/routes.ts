// The `./routes` facet: what a server composing this package answers for its
// person's connections.
//
// - `POST /connections/authorize` begins a sign-in from the browser, with the
//   same integration authorization as `yak auth`.
// - `GET /connections/callback` is where the service sends the person back,
//   which finishes it. The attempt waits in this process under its `state`,
//   so a return naming none it began connects nothing.
// - `/connections/hooks/<connection>` keeps a webhook the service sends
//   (./webhook.ts) in this graph, where @yaks/hook is composed too.
//
// yaks.app serves its own addresses for these (@yaks/connections/connection-signin
// and connection-doors), for many people and spaces.
import { readBody } from '@yaks/api/body'
import type { Handler, Route } from '@yaks/api/routed'
import { person } from '@yaks/cli/config'
import type { Config } from '@yaks/cli/config'
import type { Bundle, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { line } from '@yaks/query'
import type { Vault } from '@yaks/secrets'
import { EID } from '@yaks/tools/arguments'
import type { Vocab } from '@yaks/vocab'
import { authorize } from './authorize.ts'
import { CONNECTION } from './identity.ts'
import { webhook } from './webhook.ts'

/** What this facet reads off the host it is composed into. */
export type Hosting = {
  config?: Config
  vocab: Vocab
  graph: Graph
  vault?: Vault
  who?: (request: Request) => unknown
  /** aborts as the host closes, forgetting the sign-ins under way */
  stopping?: AbortSignal
  report?: (error: unknown) => unknown
  /** the transport a sign-in's tokens are exchanged over */
  fetch?: typeof fetch
}

/** Where a service sends a person back once they sign in. */
export let CALLBACK = '/connections/callback'

/** Where a service's webhooks for a connection arrive. */
export let HOOKS = '/connections/hooks/'

// The page a sign-in is begun from, and comes back to.
let PAGE = '/config'

let PRIVATE = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
}

/** The doors, over one host. */
export let routes = (host: Hosting): Route[] => {
  let { vault, graph } = host
  if (!vault || !host.vocab.comp(CONNECTION)) return []

  let auth: Promise<ReturnType<typeof authorize>> | undefined
  let signing = () =>
    auth ??= person({
      graph,
      config: host.config ?? { db: ':memory:', plugins: [] },
    }).then((owner) =>
      authorize({ graph, vault, owner }, { fetch: host.fetch })
    ).catch((error) => {
      auth = undefined
      throw error
    })
  host.stopping?.addEventListener(
    'abort',
    () => void auth?.then((a) => a.close()).catch(() => {}),
    { once: true },
  )

  let begin: Handler = async (request) => {
    await host.who?.(request)
    // A server behind a proxy that ends TLS reads its own address as http, so
    // the site is told by its host, and its address by the page's own origin.
    let origin = request.headers.get('origin')
    let { host: here, origin: own } = new URL(request.url)
    if (origin && (!URL.canParse(origin) || new URL(origin).host != here)) {
      throw new Refused('Sign in from this site')
    }
    if (!request.headers.get('content-type')?.includes('application/json')) {
      throw new Refused('Expected a JSON authorization request')
    }
    let { action, name, callback } = JSON.parse(await readBody(request))
    if (!['list', 'begin', 'complete', 'cancel'].includes(action)) {
      throw new Refused('Unknown authorization action')
    }
    if (
      name != null && typeof name != 'string' ||
      callback != null && typeof callback != 'string'
    ) {
      throw new Refused('Name and return URL must be text')
    }
    return Response.json(
      await (await signing()).run(action, name, callback, undefined, {
        returns: `${origin ?? own}${CALLBACK}`,
      }),
      { headers: PRIVATE },
    )
  }

  let back: Handler = async (request) => {
    await host.who?.(request)
    let failed = (status: number, why: string) =>
      new Response(`${why} Go back to ${PAGE} and sign in again.`, {
        status,
        headers: { ...PRIVATE, 'content-type': 'text/plain; charset=utf-8' },
      })
    try {
      if (!await (await signing()).arrived(new URL(request.url).searchParams)) {
        return failed(400, 'This sign-in expired or was already finished.')
      }
    } catch (error) {
      await host.report?.(error)
      return failed(502, "The sign-in didn't finish.")
    }
    return new Response(null, {
      status: 303,
      headers: { ...PRIVATE, location: PAGE },
    })
  }

  let hook: Handler = (request) => {
    let path = new URL(request.url).pathname
    let eid = path.slice(HOOKS.length)
    return webhook({
      request,
      path,
      read: graph.read,
      vault,
      find: async () => {
        if (!EID.test(eid)) return null
        let [connection] = await graph.read(
          line`.entity.eid=${eid}&.${CONNECTION}&*`,
        )
        return connection
          ? {
            connection,
            keep: (kept: Bundle[]) => graph.apply(kept, { trusted: true }),
          }
          : null
      },
    })
  }

  return [
    { method: 'POST', path: '/connections/authorize', handle: begin },
    { method: 'GET', path: CALLBACK, sensitive: true, handle: back },
    ...host.vocab.comp('hook')
      ? [{ method: '*', path: `${HOOKS}*`, handle: hook }]
      : [],
  ]
}
