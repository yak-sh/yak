// The friends dock's page, framed in an app's side-car
// (@yaks/platform/friends-pane): the signed-in person's dock, or the ask to
// sign in, framed by the app's hostname and by the platform canvas that
// may hold the app.
import { apex, type Host, url } from '@yaks/platform/host'
import { FRIENDS_PANE, paneParent } from '@yaks/friends/friends-pane'
import {
  FRIENDS_PANE_LAYOUT,
  friendsPaneCss,
  friendsPaneView,
} from '@yaks/friends/friends-pane-view'
import { asset } from '@yaks/platform/site-assets'
import { page } from './document.ts'

/** What a host lends the dock's page. */
export type FriendsPaneHost<E> = {
  /** the person signed in, or null */
  person: (req: Request, env: E) => Promise<string | null>
  /** the skin they chose for the platform's pages */
  skin: (
    env: E,
    person: string,
  ) => Promise<NonNullable<Parameters<typeof page>[1]>['skin']>
}

/** The page at the apex's `FRIENDS_PANE`, for a parent on one of the
 * platform's hostnames; anything else is not this page's. */
export let friendsPane = <E extends Host>(
  host: FriendsPaneHost<E>,
): (req: Request, env: E) => Promise<Response | null> =>
async (req, env) => {
  let at = new URL(req.url)
  if (at.pathname != FRIENDS_PANE || req.method != 'GET') return null
  let parent = paneParent(at.searchParams.get('origin'), apex(env))
  if (!parent) return new Response(null, { status: 400 })
  let person = await host.person(req, env)
  let login = new URL(url(env, '/login'))
  login.searchParams.set('return', parent)
  return page(
    env,
    {
      title: 'Friends',
      layout: FRIENDS_PANE_LAYOUT,
      skin: person ? await host.skin(env, person) : undefined,
      dates: false,
      head: `<style>${friendsPaneCss}</style>
<script type="module" src="${asset(env, '_friends-pane.js')}"></script>`,
      headers: {
        'cache-control': 'private, no-store',
        'referrer-policy': 'no-referrer',
        'content-security-policy':
          `frame-ancestors 'self' ${parent}; form-action 'none'; base-uri 'none'`,
        'x-robots-tag': 'noindex',
      },
    },
    friendsPaneView(
      person ? { person, apex: apex(env) } : null,
      login.href,
    ),
  )
}
