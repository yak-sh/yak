// A space's old builder door, `/api/build`, still posted to by a page drawn
// before the New app screen asked the Operator: its line is said in the
// person's conversation as that screen says it, and they are sent there.
import { writes } from '@yaks/member'
import type { Who } from '@yaks/platform/caller'
import { type Host, url } from '@yaks/platform/host'
import { chatPath, managePath, signInAt } from '@yaks/platform/routes'
import { json } from '@yaks/tracker/refused'
import { NOBODY, NOT_A_WRITER } from './operator-seat.ts'
import type { Sending } from './operator-send.ts'

export let oldDoor = async (
  req: Request,
  { env, slug, who, send }: {
    env: Host
    slug: string
    who: Who
    send: (sending: Sending) => Promise<unknown>
  },
): Promise<Response> => {
  // Its socket is gone, so such a page's script falls back to posting.
  if (req.method != 'POST') {
    return new Response(null, { status: 405, headers: { allow: 'POST' } })
  }
  if (!who.person) {
    return json(401, 'not_a_writer', NOBODY, signInAt(req.url, env))
  }
  if (!writes(who.role)) return json(403, 'not_a_writer', NOT_A_WRITER)
  let say = String((await req.formData()).get('say') ?? '').trim()
  let id = crypto.randomUUID()
  if (say) {
    await send({
      id,
      say,
      request: {
        channel: 'chat',
        page: url(env, managePath('new', slug)),
        new_app: true,
      },
    })
  }
  return new Response(null, {
    status: 303,
    headers: { location: url(env, chatPath(slug, say ? id : undefined)) },
  })
}
