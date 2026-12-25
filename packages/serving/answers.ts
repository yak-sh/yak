// The headers and redirects any part of serving answers with.
import { waits } from '@yaks/api'
import { FILED } from '@yaks/api/refuse'
import { onFile } from '@yaks/workerd/defects'

/** What an error's answer tells the page: the wait it asks for (a stopped
 * store's), and that it is already on file, so the page's reporter
 * (@yaks/tracker/page) files it no second time. */
export let carrying = (error: unknown): Record<string, string> => {
  let wait = waits(error)
  return {
    ...wait == null ? {} : { 'retry-after': String(wait) },
    ...onFile(error) ? { [FILED]: '1' } : {},
  }
}

/** An address the app has left, answered as the move it was. Permanent, so a
 * link someone holds heals itself: 301 for a read, 308 for everything else,
 * because a 301 is retried as a GET and a page writing to its old
 * `/api/apply` would land on the new one as a read (C-32574 item 4). */
export let moved = (req: Request, to: string): Response =>
  new Response(null, {
    status: req.method == 'GET' || req.method == 'HEAD' ? 301 : 308,
    headers: { location: to },
  })
