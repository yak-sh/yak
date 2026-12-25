// An HTTP binding for the store's existing metered sender.
import type { Sender } from '@yaks/host/senders'
import type { Comp, Eid } from '@yaks/graph'
import { message, sendable } from '@yaks/mail'

/** Send a letter from the app's own mailbox. */
export let mailRequest = async (
  request: Request,
  from: string,
  sender: Sender,
  id: Eid,
): Promise<Response> => {
  if (request.method != 'POST') return new Response(null, { status: 405 })
  let args = await request.json().catch(() => null) as Comp | null
  if (
    !args || typeof args.to != 'string' || !sendable(args.to) ||
    typeof args.subject != 'string' || typeof args.body != 'string'
  ) {
    return Response.json({ error: 'Pass to, subject and body.' }, {
      status: 400,
    })
  }
  let letter = {
    entity: { eid: id },
    mail: { from },
    doc: { title: args.subject, body: args.body },
  }
  return Response.json(await sender.send({ ...message(letter, args.to), id }))
}
