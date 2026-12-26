// An app's calendar at its address. The public one follows the anonymous read
// policy; a private token is looked up in the app's store.
import type { Door } from '@yaks/durable-object/door'
import { calendarOf } from '@yaks/forms/feed'
import { mode, reads } from '@yaks/member'
import type { App } from '@yaks/platform/directory-types'
import { KERNEL, metaOf } from '@yaks/store/meta'

/** `/calendar.ics`, or `/calendar/<token>.ics` with its token. */
export let calendarOut = async (
  req: Request,
  store: Door,
  app: Pick<App, 'access'>,
  token?: string,
  mayRead: boolean = false,
): Promise<Response> => {
  if (!token && !mayRead && !reads(mode(app.access), null)) {
    return new Response('Public calendar not found.', { status: 404 })
  }
  if (req.method != 'GET' && req.method != 'HEAD') {
    return new Response('Use GET to read the calendar.', {
      status: 405,
      headers: { allow: 'GET, HEAD' },
    })
  }
  if (token) {
    return store.consume(
      `/calendar?${new URLSearchParams({ token })}`,
      async (r) =>
        new Response(req.method == 'HEAD' ? null : await r.text(), r),
      { method: req.method },
      KERNEL,
    )
  }
  // A feed the kernel let this caller read (a friends-only app's, `mayRead`)
  // is read as the kernel; a public one is read as anyone may.
  let rows = await metaOf(store).query(
    '.event ?doc ?created ?updated !cancelled',
    { trusted: mayRead },
  )
  return calendarOf(req, rows, mayRead)
}
