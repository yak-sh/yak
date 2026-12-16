// A draft's preview link opened in a tab by a signed-in member of its app:
// the platform's frame page around the walled draft, wearing the side-car the
// app's live pages give the person, its chat the app's (@yaks/platform/draft-frame).
import { draftFrame } from '@yaks/platform/draft-frame'
import type { App, Space } from '@yaks/platform/directory-types'
import { PRIVATE } from '@yaks/platform/preview'
import { cornerAt } from './apps.ts'
import type { Env } from './env.ts'
import { pageScript } from './page-script.ts'
import { asset } from './sheets.ts'

/** Whether `req` opens a page of a link in a tab of its own, where the frame
 * page answers it; the frame's own request for the draft is an `iframe`. */
export let opensTab = (req: Request) =>
  req.method == 'GET' && req.headers.get('sec-fetch-dest') == 'document'

/** The frame page for the person `req`'s session names, showing `draft`
 * (an open draft's id) of `app` at the link's `mount`, or null where they
 * have no side-car on the app: signed out, or holding a link to an app they
 * are not a member of. */
export let framePage = async (
  req: Request,
  env: Env,
  space: Space,
  app: App,
  mount: string,
  draft?: string,
): Promise<Response | null> => {
  let corner = await cornerAt(req, env, () => Promise.resolve({ space, app }))
  // The app's chat, as its live pages hold it, without the pencil: edit mode
  // works on a page's own document, which the frame keeps apart.
  let chat = corner.edit ?? corner.chat
  if (!chat) return null
  let { tags } = await pageScript(
    env.ASSETS,
    `/${app.slug}/`,
    app.version ?? 0,
    {
      badge: null,
      frame: true,
      chat,
      operator: corner.operator,
      app: corner.app,
      space: corner.space,
      skin: corner.skin,
      person: corner.person,
      sidecar: corner.sidecar,
      files: (name) => asset(env, name),
    },
  )
  let { pathname, search } = new URL(req.url)
  return new Response(
    draftFrame({
      title: app.title || app.slug,
      src: pathname + search,
      mount,
      draft,
      tags,
    }),
    {
      headers: { ...PRIVATE, 'content-type': 'text/html; charset=utf-8' },
    },
  )
}
