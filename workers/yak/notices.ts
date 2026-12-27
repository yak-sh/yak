// The gateway's door to an app's notices (@yaks/mail/notices), which its
// store answers.
import { appReads } from '@yaks/member/app-authority'
import { type Noticing, reply } from '@yaks/mail/notices'
import { noticeSeals } from '@yaks/platform/seal'
import type { Answer } from './apps.ts'
import type { Stored } from './facets/store.ts'
import { appStore, url } from './directory.ts'
import { KERNEL } from '@yaks/store/meta'
import { place, tooMany, within } from '@yaks/workerd/rate'
import { failing } from '@yaks/workerd/defects'

/** What this store lends its notices. */
export let noticing = (at: Stored): Noticing => ({
  get graph() {
    return at.graph
  },
  get app() {
    return at.app
  },
  mail: () => at.mail(),
  seals: at.env.SESSION_SECRET ? noticeSeals(at.env.SESSION_SECRET) : undefined,
})

/** Public app API: a visitor can request consent, never send arbitrary mail. */
export let notices: Answer = async (
  { req, env, path, space, app, who, refuse },
) => {
  if (
    !['/notices/subscribe', '/notices/confirm', '/notices/unsubscribe']
      .includes(path)
  ) return null
  let action = path.split('/').at(-1)!
  if (action == 'subscribe' && !appReads(app.access, who)) {
    return refuse('not_a_reader')
  }
  if (
    !(req.method == 'POST' || (action != 'subscribe' && req.method == 'GET'))
  ) return reply('Method not allowed.', 405)
  if (
    action == 'subscribe' &&
    !await within(env.SIGNIN_RATE, place(req), failing('rate limit'))
  ) {
    return tooMany()
  }
  let init: RequestInit = { method: req.method }
  if (action == 'subscribe') {
    let email: unknown
    try {
      email = req.headers.get('content-type')?.includes('application/json')
        ? (await req.json() as { email?: unknown }).email
        : (await req.formData()).get('email')
    } catch {
      return reply('Enter an email address.', 400)
    }
    init.body = JSON.stringify({ email, root: url(space, app, env) })
  }
  let query = new URLSearchParams({
    action,
    t: new URL(req.url).searchParams.get('t') ?? '',
  })
  return appStore(env.STORE, space, app, env).consume(
    `/notices?${query}`,
    async (r) => new Response(await r.text(), r),
    init,
    KERNEL,
  )
}
