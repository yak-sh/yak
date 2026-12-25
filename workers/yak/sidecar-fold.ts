import { type Clock, system } from '@yaks/fp'
import type { SidecarFold } from '@yaks/ux/sidecar-fold'
import type { Directory } from './directory.ts'

/** The apex and app doors both write the authenticated person's preference. */
export let sidecarFold = async (
  req: Request,
  dir: Pick<Directory, 'apply' | 'panes'>,
  person: string | null,
  clock: Clock = system,
): Promise<Response> => {
  let headers = { 'cache-control': 'private, no-store' }
  // Each no says why, so the page's reporter reads it as one (@yaks/tracker).
  let no = (status: number, error: string, message: string) =>
    Response.json({ error, message }, { status, headers })
  if (!person) return no(401, 'Unauthorized', 'Sign in to keep this choice.')
  if (req.method == 'GET') {
    let { sidecar } = await dir.panes(person)
    return Response.json({ person, tucked: false, ...sidecar }, { headers })
  }
  if (req.method != 'POST') {
    return new Response(null, {
      status: 405,
      headers: { ...headers, allow: 'GET, POST' },
    })
  }
  let change = await req.json().catch(() => null)
  if (
    !change || typeof change != 'object' || !('person' in change) ||
    change.person != person
  ) {
    return no(409, 'Stale', 'Someone else is signed in here now.')
  }
  if (!('tucked' in change) || typeof change.tucked != 'boolean') {
    return new Response(null, { status: 400, headers })
  }
  let fold: SidecarFold = { tucked: change.tucked, at: clock.now() }
  await dir.apply({
    entities: [{ entity: { eid: person }, desk_sidecar: fold }],
  }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
  return Response.json(fold, { headers })
}
