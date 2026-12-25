/**
 * `@yaks/platform/installs` — what every door knows of an app installed from
 * somebody's publication: where it lands ({@link landing}) and, where it is
 * sandboxed, how it is walled off. Taking, pinning and updating the copy are
 * @yaks/gallery's.
 *
 * The space is the trust boundary (C-37980): a copy of a release the space
 * has reason to trust runs like the space's own apps (@yaks/gallery/copy-rules
 * `vetted`). Any
 * other is born in the sandbox (D-37901, T-1857), and its space's owner may
 * let it out, or put any copy in, one install at a time ({@link sandboxing}).
 * A sandboxed app is served the way a phone serves a third-party app, in an
 * opaque origin of its own:
 *
 *  - The wall: every answer the app gives carries `Content-Security-Policy:
 *    sandbox …` without `allow-same-origin` ({@link walled}), so the browser
 *    runs its page in an origin nobody shares — no cookie, no storage, no
 *    reading its siblings — and `Referrer-Policy: no-referrer`, so the
 *    address below never leaves in a header.
 *  - The page token: the cookie authenticates the page load and nothing after
 *    it. The page is handed a token sealed for this app's store and this
 *    person, in its `<base href>` as `/<app>/~<token>/` ({@link tokenOf}), or
 *    as a bearer ({@link bearerOf}). The host seals and opens it.
 *  - Storage: an opaque origin has no localStorage, so the page is given one,
 *    its keys woven into the page beside the token ({@link stored}).
 *
 * ```ts
 * import { walled } from '@yaks/platform/installs'
 * import { assertEquals } from '@std/assert'
 * let res = walled(new Response('hi'))
 * assertEquals(res.headers.get('referrer-policy'), 'no-referrer')
 * ```
 *
 * @module
 */
// ── Where a copy lands ───────────────────────────────────────────────────

/**
 * The slug a copy lands at: `as` where the installer said one, else the
 * published app's own `slug` where it is `vacant` in the space, else its
 * published `name`, numbered `-2`, `-3`, … until one is. An app is written at
 * its own address — a page that names `/chores/api/client.js`, an app that
 * reaches a sibling by name — so a copy landing at another is renamed out
 * from under its own files (C-32905 items 1 and 3).
 */
export let landing = async (
  slug: string,
  name: string,
  vacant: (slug: string) => Promise<boolean>,
  as: string | null = null,
): Promise<string> => {
  if (as != null) return as
  if (await vacant(slug)) return slug
  let s = name
  for (let n = 2; !(await vacant(s)); n++) {
    let suffix = `-${n}`
    s = name.slice(0, 63 - suffix.length) + suffix
  }
  return s
}

/** Whether anyone may have the files of the release the app offers: a
 * published app's, which installing hands to whoever asks, private or not.
 * Its other releases, and its data, stay its own people's. */
export let offered = (app: { published?: unknown }): boolean => !!app.published

// ── The sandbox ──────────────────────────────────────────────────────────

/** Whether this app runs walled off from its space: a copy its space's owner
 * sandboxed. */
export let sandboxed = (
  app: { installed?: { sandboxed?: string | null } | null },
): boolean => !!app.installed?.sandboxed

/** What a copy's pin is written with to put it in the sandbox or let it
 * out. `trusted` is the build before this one's name for the reverse,
 * kept in step so that build serves every copy as this one does, until a
 * later release drops it (D-37972, expand then contract). */
export let sandboxing = (
  on: boolean,
  at: string = new Date().toISOString(),
) => ({
  sandboxed: on ? at : null,
  trusted: on ? null : at,
})

// The wall itself. Scripts, forms and popups are what an app is; the one
// flag that would undo the rest, `allow-same-origin`, is never here.
export let SANDBOX = 'sandbox allow-scripts allow-forms allow-popups'

/** An answer from a sandboxed app, walled: the sandbox, and no referrer, so
 * the token in the page's own addresses is never sent anywhere else.
 * Appended, so an app worker's own policy stacks with it rather than
 * replacing it. A socket has no headers to add. */
export let walled = (res: Response): Response => {
  if (res.status == 101) return res
  let headers = new Headers(res.headers)
  headers.append('content-security-policy', SANDBOX)
  headers.set('referrer-policy', 'no-referrer')
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}

/** The token segment leading an app-relative path, and the path after it.
 * `/~abc/api/query` is `{token: 'abc', rest: '/api/query'}`. */
export let tokenOf = (path: string): {
  token: string
  rest: string
} | null => {
  let hit = /^\/~([^/]+)(\/.*)?$/.exec(path)
  return hit ? { token: hit[1], rest: hit[2] ?? '/' } : null
}

/** The other way to hand one over: `Authorization: Bearer <token>`. */
export let bearerOf = (req: Request): string | null =>
  /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1] ??
    null

/** A sibling's address as a sandboxed page asks it: with the page's own
 * token after the sibling's slug, which opens the sibling's `/api/` where the
 * page's app is attached to it (store_attach). `page` is the page client's
 * own address, which carries the sealed token as `/<app>/~<body>.<mac>/`.
 * A draft preview uses a short code for its own app. Its sibling queries
 * use the public query door without that code.
 *
 * ```ts
 * import { carried } from '@yaks/platform/installs'
 * import { assertEquals } from '@std/assert'
 * let page = new URL('https://ada.yaks.app/office/~body.mac/api/client.js')
 * let at = (path: string, from = page) =>
 *   carried(new URL(path, 'https://ada.yaks.app'), from).pathname
 * assertEquals(at('/shop/api/'), '/shop/~body.mac/api/')
 * assertEquals(at('/office/~body.mac/api/'), '/office/~body.mac/api/')
 * assertEquals(at('/shop/api/', new URL('https://ada.yaks.app/office/api/')), '/shop/api/')
 * let draft = new URL('https://ada.yaks.app/office/~k3f9x2ab7q1z/api/client.js')
 * assertEquals(at('/shop/api/', draft), '/shop/api/')
 * assertEquals(at('/office/~k3f9x2ab7q1z/api/', draft), '/office/~k3f9x2ab7q1z/api/')
 * assertEquals(at('/'), '/')
 * ```
 */
export let carried = (at: URL, page: URL): URL => {
  let token = /^\/[^/]+\/(~[\w-]+\.[\w-]+)\//.exec(page.pathname)?.[1]
  if (!token || at.host != page.host || /^\/[^/]+\/~/.test(at.pathname)) {
    return at
  }
  let out = new URL(at)
  out.pathname = at.pathname.replace(/^(\/[^/]+\/)/, `$1${token}/`)
  return out
}

/** The tags a sandboxed page is given for storage: the person's saved keys
 * as an inert JSON block, then the classic script that reads it, ahead of
 * every script of the page's own so `localStorage` is there before they run.
 * `<` is escaped, so no saved value can close the block. */
export let stored = (
  at: string,
  keys: Record<string, string>,
  saves: boolean,
): string =>
  '<script type="application/json" id="yak-storage">' +
  JSON.stringify({ saves, keys }).replaceAll('<', '\\u003c') +
  `</script><script src="${at}api/storage.js"></script>`
