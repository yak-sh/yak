// Publish a live app's posted rows through the metered public file door.
import type { Copy } from '@yaks/copy'
import { seen } from '@yaks/browser/render'
import { browserDollars } from '@yaks/browser/price'
import { type Visit, visitTime } from '@yaks/browser/visit'
import { type Ledger, onHold } from '@yaks/billing/model-spend'
import { BudgetError } from '@yaks/billing/meter'
import type { Ask } from '@yaks/blog/http'
import type { Directory } from '@yaks/platform/directory-client'
import { appUrl, type Host, url } from '@yaks/platform/host'
import { HOME_APP, platformSpace } from '@yaks/platform/names'
import { sandboxed } from '@yaks/platform/installs'
import { door, type Room } from '@yaks/serving/public-files'
import { blobBytes, type FileEnv } from '@yaks/serving/file-reads'
import { blobPrefix } from '@yaks/blob/blob-prefix'
import { refreshBlog } from './pages/blog.tsx'

type At = Pick<Parameters<typeof door>[0], 'app' | 'space'> & {
  env: FileEnv & Host & Parameters<typeof seen>[0]
  go: (path: string, init: RequestInit) => Promise<Response>
}

// How long a card waits for a space with no budget left before it asks again.
let FUNDS = 24 * 60 * 60_000

// The largest lead picture held whole; the editor's are far smaller.
let PICTURE = 10 * 1024 * 1024

export let publishBlog = async (
  { env, app, space, go }: At,
  dir: Directory,
  copy: Copy,
  check: () => Promise<unknown>,
  room: Room,
  ledger: Ledger,
): Promise<void> => {
  let home = platformSpace(space) && app.slug == HOME_APP
  // An app opts in by declaring the `blog_publish` effect in its vocab.json.
  if (sandboxed(app)) return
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
    picture: async (sha) => {
      let bytes = await blobBytes(env, app, blobPrefix(space, app), sha)
      if (!bytes.ok) {
        await bytes.body?.cancel()
        throw new Error(`The post's picture answered ${bytes.status}.`)
      }
      if (Number(bytes.headers.get('content-length')) > PICTURE) {
        await bytes.body?.cancel()
        throw new Error('A post picture is at most 10 MiB.')
      }
      return await bytes.blob()
    },
    png: async (html, width, height) => {
      let visit: Visit = {
        url: new URL('blog', base).href,
        html,
        audit: false,
        repeatable: true,
        view: { width, height, wait: 0, touch: false, dark: false },
      }
      // Each card's browser time is the space's own spend.
      let { image } = await onHold(
        ledger,
        space,
        browserDollars(visitTime(visit)),
        'models',
        (spent) =>
          seen(env, visit, (ms) => {
            spent(browserDollars(ms))
            return Promise.resolve()
          }),
        { source: 'browser' },
      ).catch((error) => {
        throw error instanceof BudgetError
          ? Object.assign(error, { retry: { defer: true, after: FUNDS } })
          : error
      })
      if (!image || image.length > 4 * 1024 * 1024) {
        throw new Error('Expected a browser screenshot of at most 3 MiB.')
      }
      return new Blob([Uint8Array.fromBase64(image)], { type: 'image/png' })
    },
  })
}
