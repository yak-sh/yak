// A child stack's routes for its app: a release's files (./files-routes.ts) with
// its own worker asked ahead of them, for a host that lends `worker`
// (./lent.ts). The worker's 404 is its pass, and answers only where the files
// hold nothing either. `/api/` stays the store's, and a request the worker
// makes through its doors is never handed back to it.
import type { Handler, Route } from '@yaks/api/routed'
import { configOf, routes as files } from './files-routes.ts'
import { workerFirst } from './files.ts'
import { GRANT } from '@yaks/platform/routes'
import type { Options } from '@yaks/store/lent'
import type { LocalWorker } from '@yaks/store/local-worker-type'

let reads = (req: Request) => req.method == 'GET' || req.method == 'HEAD'

let ahead = (
  worker: LocalWorker,
  file: NonNullable<Options['store']['file']>,
  behind: Handler,
): Handler =>
async (req) => {
  let { pathname } = new URL(req.url)
  let asked = !pathname.startsWith('/api/') &&
    !req.headers.has(GRANT) &&
    workerFirst((await configOf(file)).assets, pathname)
  let own = asked ? await worker.page(req) : null
  if (own && own.status != 404) return own
  let page = reads(req) ? await behind(req) : null
  if (own && (!page || page.status == 404)) {
    await page?.body?.cancel()
    return own
  }
  await own?.body?.cancel()
  return page ?? new Response('not found', { status: 404 })
}

export let routes = (
  host: Parameters<typeof files>[0],
  options: Options,
): Route[] => {
  let { worker, file } = options.store
  let served = files(host, options)
  return worker && file
    ? served.map((r) =>
      r.path == '/*'
        ? { ...r, method: '*', handle: ahead(worker, file, r.handle) }
        : r
    )
    : served
}
