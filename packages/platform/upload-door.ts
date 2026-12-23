// Where a link `app_upload_link` signed is redeemed: one PUT of the file it
// names, admitted afresh as a current writer of the app it was signed for.
import { bodyOf } from '@yaks/blob'
import { Untaken } from '@yaks/blob/upload'
import { CallError } from '@yaks/tools/errors'
import { refusing } from '@yaks/workerd/defects'
import {
  openUpload,
  UPLOAD_PATH,
  type UploadTicket,
} from './connector-upload.ts'
import { json } from './refused.ts'
import type { Reach } from './tool-reach.ts'
import { save } from './upload-tools.ts'

/** What a host lends the door: the key its links are signed with, its clock,
 * and the reach of the person a ticket names. */
export type Receiving = {
  secret?: string
  now: () => number
  reach: (ticket: UploadTicket) => Pick<Reach, 'rows' | 'address'>
}

export let receiveUpload = async (
  request: Request,
  { secret, now, reach: reaching }: Receiving,
): Promise<Response> => {
  if (request.method != 'PUT') {
    return new Response(null, { status: 405, headers: { allow: 'PUT' } })
  }
  let token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)
    ?.[1]
  let ticket = token && secret && await openUpload(secret, token, now())
  if (!ticket) {
    return json(401, 'invalid_upload_link', 'Request a new upload link.')
  }
  try {
    let reach = reaching(ticket)
    let at = await reach.rows({ space: ticket.space, app: ticket.app }, true)
    let keep = await at.uploads()
    let { file } = ticket
    let value = await save(reach, at, keep, bodyOf(request), file, file)
    return Response.json(value, { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    if (error instanceof Untaken) {
      return json(error.status, error.code, error.message)
    }
    let status = refusing(error, { request: `PUT ${UPLOAD_PATH}` })
    return json(
      status,
      error instanceof CallError ? error.code : 'refused',
      (error as Error).message,
    )
  }
}
