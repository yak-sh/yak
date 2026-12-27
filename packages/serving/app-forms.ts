/**
 * An app's form door at the edge (@yaks/forms/routes): the form is answered in
 * the app's store, which holds its rows, and the browser here, where its
 * address is. The edge says who is asking and how they first came, which only
 * it knows, and sends a submission as its bytes, never its stream, so the
 * store's door can send it again when a deploy's restart cuts it off
 * (@yaks/store/door `storeOf`).
 *
 * @module
 */
import type { Door } from '@yaks/durable-object/door'
import type { Door as Shown } from '@yaks/forms/fill'
import { FORM, native, noFile, refusal } from '@yaks/forms/routes'
import type { App, Space } from '@yaks/platform/directory-types'
import { ARRIVED_HEADER } from '@yaks/platform/names'
import { ADDRESS } from '@yaks/platform/routes'
import { KERNEL } from '@yaks/store/meta'
import { resend } from '@yaks/store/page-wire'
import { heard, packed } from '@yaks/visits/arrival'
import type { Answer, Asked } from './api-answers.ts'

// How the sender first came to the app, off its own cookie, for the store to
// keep on their registration (@yaks/visits/arrival).
let arrivedOf = (req: Request, app: string): Record<string, string> => {
  let came = heard(req.headers.get('cookie'), app)
  return came ? { [ARRIVED_HEADER]: packed(came) } : {}
}

/** What a host lends the form door. */
export type FormsHost<E> = {
  /** an app's own store */
  store: (env: E, space: Space, app: App) => Door
}

/** An app's form door, `./api/form/<form>`, over a host. */
export let formsDoor = <E>(host: FormsHost<E>): (
  asked: Pick<Asked<E>, 'req' | 'env' | 'path' | 'space' | 'app' | 'who'>,
) => ReturnType<Answer<E>> =>
({ req, env, path, space, app, who }) => {
  if (!/^\/form\/[^/]+$/.test(path)) return null
  let store = host.store(env, space, app)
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
