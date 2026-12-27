// The doors an app's store answers about its uploads: whether one may be
// served, or many asked together. The host lets in only the kernel, vouches the
// caller and lends the store's reads.
import { json } from '@yaks/api'
import type { Route } from '@yaks/api/routed'
import type { Read } from './upload.ts'
import type { UploadAddress, uploadReads } from './uploads.ts'

/** What a store lends the doors about its uploads. */
export type UploadDoorsHost = {
  /** the app the store holds */
  app: () => string | null
  /** vouches the caller, throwing where it may not ask */
  authenticate: (request: Request) => unknown
  read: Read
}

let missing = () => json({ error: 'NotFound', message: 'no route' }, 404)

/** The doors a store answers about its uploads. Asks for one that arrive
 * together are read together. */
export let uploadDoors = (host: UploadDoorsHost): Route[] => {
  let held: { app: string; read: ReturnType<typeof uploadReads> } | undefined
  let answer = async (
    request: Request,
    asks: unknown,
    say: (
      asks: UploadAddress[],
      app: string,
      kit: typeof import('./uploads.ts'),
    ) => Promise<unknown>,
  ) => {
    let kit = await import('./uploads.ts')
    let app = host.app()
    if (
      !app || !Array.isArray(asks) || !asks.length ||
      asks.length > kit.UPLOAD_BATCH || !asks.every(kit.uploadAddress)
    ) return missing()
    await host.authenticate(request)
    return Response.json(await say(asks, app, kit))
  }
  return [
    {
      method: 'GET',
      path: '/uploads/servable',
      handle: (request) => {
        let query = new URL(request.url).searchParams
        let ask = { sha: query.get('sha'), eid: query.get('rep') }
        return answer(request, [ask], ([one], app, kit) => {
          if (held?.app != app) {
            held = {
              app,
              read: kit.uploadReads((all) =>
                kit.servableUploads(host.read, app, all)
              ),
            }
          }
          return held.read(one)
        })
      },
    },
    {
      method: 'POST',
      path: '/uploads/permissions',
      handle: async (request) =>
        answer(
          request,
          await request.json(),
          (asks, app, kit) => kit.servableUploads(host.read, app, asks),
        ),
    },
  ]
}
