// GET /api/app: the app a command's selector names, without asking the app to
// declare a command (@yaks/directory/app-address `resolveApp`). The store's own
// doors still decide what this caller may read once it gets there.
import { directory } from './directory.ts'
import * as dirPart from './directory.ts'
import { resolveApp } from '@yaks/directory/app-address'
import { bound, type Env } from './env.ts'
import { asking } from './asking.ts'
import { challenge } from '@yaks/identity/asking'

export let fetch = async (req: Request, env: Env): Promise<Response> => {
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
  let { who } = await asking(env, req)
  let said = new URL(req.url).searchParams.get('app') ?? ''
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let found = await resolveApp(env, dir, who, said)
  return 'status' in found
    ? no(found.status, found.code, found.message)
    : Response.json(found)
}
