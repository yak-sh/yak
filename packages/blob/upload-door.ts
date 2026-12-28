// Where a link `app_upload_link` signed is redeemed: one PUT of the file it
// names, admitted afresh as a current writer of the app it was signed for.
import { bodyOf } from './mod.ts'
import { Untaken } from './upload.ts'
import { CallError } from '@yaks/tools/errors'
import type { Signer } from './signer.ts'
import { openUpload, type UploadTicket } from './connector-upload.ts'
import { json } from './answer.ts'
import { publishing, type Reach, save } from './upload-tools.ts'

/** What a host lends the door: what its links are signed with, its clock,
 * the reach of the person a ticket names, and the status a failure that is not
 * the file's own is answered with, reported where it is ours. */
export type Receiving = {
  signer?: Signer
  now: () => number
  refusing: (error: unknown) => number
  reach: (ticket: UploadTicket) => Pick<Reach, 'rows' | 'address'>
}

export let receiveUpload = async (
  request: Request,
  { signer, now, refusing, reach: reaching }: Receiving,
): Promise<Response> => {
  if (request.method != 'PUT') {
    return new Response(null, { status: 405, headers: { allow: 'PUT' } })
  }
  let token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)
    ?.[1]
  let ticket = token && signer && await openUpload(signer, token, now())
  if (!ticket) {
    return json(401, 'invalid_upload_link', 'Request a new upload link.')
  }
  try {
    let reach = reaching(ticket)
    let at = await reach.rows({ space: ticket.space, app: ticket.app }, true)
    let { file, path } = ticket
    if (path !== undefined) {
      return await (await publishing(at, path))(request, file)
    }
    let keep = await at.uploads()
    let value = await save(reach, at, keep, bodyOf(request), file, file)
    return Response.json(value, { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    if (error instanceof Untaken) {
      return json(error.status, error.code, error.message)
    }
    let status = refusing(error)
    return json(
      status,
      error instanceof CallError ? error.code : 'refused',
      (error as Error).message,
    )
  }
}
