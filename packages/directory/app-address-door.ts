// GET /api/app: the app a command's selector names, without asking the app to
// declare a command (./app-address.ts `resolveApp`). The store's own doors
// still decide what this caller may read once it gets there.
import { type Asking, challenge } from '@yaks/identity/asking'
import type { Directory } from '@yaks/platform/directory-client'
import type { Host } from '@yaks/platform/host'
import { resolveApp } from './app-address.ts'

/** What a host lends the door. */
export type AddressHost<E> = Pick<Asking<E>, 'asking'> & {
  directory: (env: E) => Directory
}

/** The door over what a host lends. */
export let addressDoor = <E extends Host>(
  host: AddressHost<E>,
): (req: Request, env: E) => Promise<Response> =>
async (req, env) => {
  let no = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, {
      status,
      headers: status == 401
        ? { 'www-authenticate': challenge(new URL(req.url), env) }
        : {},
    })
  if (req.method != 'GET') {
    return no(405, 'method_not_allowed', 'app resolution takes GET')
  }
  let { who } = await host.asking(env, req)
  let said = new URL(req.url).searchParams.get('app') ?? ''
  let found = await resolveApp(env, host.directory(env), who, said)
  return 'status' in found
    ? no(found.status, found.code, found.message)
    : Response.json(found)
}
