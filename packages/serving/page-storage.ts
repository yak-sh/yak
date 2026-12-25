// The storage a sandboxed page is given in place of its browser's own.
import { vouched, type Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import { stored } from '@yaks/platform/installs'
import type { metaOf } from '@yaks/store/meta'

/** The script that hands a page what its person keeps in it. */
export type PageStorage<E> = (
  env: E,
  space: Space,
  app: App,
  who: Who,
  at: string,
) => Promise<string>

// What a sandboxed page is given to keep things in (installed.ts `stored`):
// the person's saved keys, read from the app's own store, or none for a
// visitor who is not signed in, whose storage lasts as long as the page. A
// draft's preview is walled the same way (preview.ts), so it is given the
// same, from the preview's own store.
/** Pages' saved keys, read through the app store's door a host lends. */
export let pageStorage = <E>(
  store: (env: E, space: Space, app: App) => Parameters<typeof metaOf>[0],
): PageStorage<E> =>
async (env, space, app, who, at) => {
  if (!who.person && !(app.shows && app.branch != null && who.via)) {
    return stored(at, {}, false)
  }
  let keys = await store(env, space, app).consume(
    '/storage',
    async (r) => {
      if (r.ok) return await r.json() as Record<string, string>
      await r.body?.cancel()
      return {}
    },
    {},
    vouched(who),
  )
  return stored(at, keys, true)
}
