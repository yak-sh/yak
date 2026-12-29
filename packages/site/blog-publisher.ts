// Publish a live app's posted rows through the metered public file door.
import type { Copy } from '@yaks/copy'
import { seen } from '@yaks/browser/render'
import type { Ask } from '@yaks/blog/http'
import type { Directory } from '@yaks/platform/directory-client'
import { appUrl, type Host, url } from '@yaks/platform/host'
import { HOME_APP, platformSpace } from '@yaks/platform/names'
import { sandboxed } from '@yaks/platform/installs'
import { door, type Room } from '@yaks/serving/public-files'
import type { FileEnv } from '@yaks/serving/file-reads'
import { refreshBlog } from './pages/blog.tsx'

type At = Pick<Parameters<typeof door>[0], 'app' | 'space'> & {
  env: FileEnv & Host & Parameters<typeof seen>[0]
  go: (path: string, init: RequestInit) => Promise<Response>
}

export let publishBlog = async (
  { env, app, space, go }: At,
  dir: Directory,
  copy: Copy,
  check: () => Promise<unknown>,
  room: Room,
): Promise<void> => {
  let home = platformSpace(space) && app.slug == HOME_APP
  // The platform funds Home’s cards. General app support needs browser
  // metering before an editor outside the platform can opt in.
  if (sandboxed(app) || !home && space.slug != 'checks') return
  let base = home ? url(env, '/') : appUrl(space, app, env)
  let ask: Ask = async (path, init) => {
    if (path.startsWith('/query?')) {
      return await go(`${path}&trusted=1&live=1`, {})
    }
    if (init?.method) await check()
    return await door({
      req: new Request(new URL(`api${path}`, base), init),
      env,
      dir,
      space,
      app,
      room,
      at: new URL(base).pathname,
    }, path.slice('/public'.length))
  }
  await refreshBlog({
    base,
    copy,
    ask,
    sheet: url(env, '/style.css'),
    ...!home ? { name: app.title ?? app.slug, home: false } : {},
    png: async (html, width, height) => {
      let { image } = await seen(env, {
        url: new URL('blog', base).href,
        html,
        audit: false,
        repeatable: true,
        view: { width, height, wait: 0, touch: false, dark: false },
      })
      if (!image || image.length > 4 * 1024 * 1024) {
        throw new Error('Expected a browser screenshot of at most 3 MiB.')
      }
      return new Blob([Uint8Array.fromBase64(image)], { type: 'image/png' })
    },
  })
}
