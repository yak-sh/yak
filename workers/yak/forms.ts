// An app's form door at yaks.app's edge (@yaks/forms/routes): the form is
// answered in the app's store, which holds its rows, and the browser here,
// where its address is. The edge says who is asking and how they first came,
// which only it knows, and sends a submission as its bytes, never its stream,
// so the store's door can send it again when a deploy's restart cuts it off
// (door.ts `storeOf`).
import { FORM, native, noFile, refusal } from '@yaks/forms/routes'
import type { Door as Shown } from '@yaks/forms/fill'
import type { Answer, Asked } from './apps.ts'
import type { Door } from '@yaks/durable-object/door'
import { appStore } from './directory.ts'
import { KERNEL } from '@yaks/store/meta'
import { ADDRESS } from '@yaks/platform/routes'
import { resend } from '@yaks/store/page-wire'
import { ARRIVED_HEADER } from '@yaks/platform/names'
import { heard, packed } from '@yaks/visits/arrival'

// How the sender first came to the app, off its own cookie, for the store to
// keep on their registration (@yaks/visits/arrival).
let arrivedOf = (req: Request, app: string): Record<string, string> => {
  let came = heard(req.headers.get('cookie'), app)
  return came ? { [ARRIVED_HEADER]: packed(came) } : {}
}

export let forms = (
  { req, env, path, space, app, who }: Pick<
    Asked,
    'req' | 'env' | 'path' | 'space' | 'app' | 'who'
  >,
): ReturnType<Answer> => {
  if (!/^\/form\/[^/]+$/.test(path)) return null
  let store = appStore(env.STORE, space, app, env)
  return native(
    async (req) =>
      store(
        `/api${path}`,
        {
          method: req.method,
          body: req.method == 'POST' ? await req.arrayBuffer() : null,
          headers: req.headers,
        },
        {
          ...KERNEL,
          ...resend(req),
          ...who.person ? { 'x-yak-person': who.person } : {},
          ...arrivedOf(req, app.eid),
        },
      ),
    (req) => req.headers.get(ADDRESS) ?? req.url,
  )(req)
}

/** A public form admits bytes only for a file question it is accepting now. */
export let formUpload = (
  req: Request,
  store: Door,
): Promise<Response | null> => {
  let params = new URL(req.url).searchParams
  return store.consume(
    `${FORM}${encodeURIComponent(params.get('form') ?? '')}`,
    async (r) => {
      if (!r.ok) return r
      let form = await r.json() as Shown
      let why = noFile(form, params.get('question'))
      if (!why) return null
      // A closed form turns the sender down. A missing question on an open
      // form is the page's mistake and remains reportable.
      return form.open
        ? new Response(why, {
          status: 400,
          headers: { 'cache-control': 'no-store' },
        })
        : refusal(why)
    },
    {},
    KERNEL,
  )
}
