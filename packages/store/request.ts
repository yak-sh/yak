// Where an app is mounted. yaks.app serves an app under a path (its slug, or
// the mount it says in `x-yak-mount`); a Worker routes below it and links
// from the public address the person used.

/** The path the app is mounted at: the platform's word for it, else under
 * the app's own name, else the root. */
export let mounted = (request: Request): string => {
  let app = request.headers.get('x-yak-app')
  return request.headers.get('x-yak-mount') ?? (app ? `/${app}/` : '/')
}

/** `request` with its path below the mount, keeping its body; the public
 * address it came to stays in `x-yak-address`. */
export let relative = (request: Request): Request => {
  let url = new URL(request.url)
  let mount = mounted(request)
  if (mount !== '/' && url.pathname === mount.replace(/\/$/, '')) {
    url.pathname = '/'
  } else if (url.pathname.startsWith(mount)) {
    url.pathname = '/' + url.pathname.slice(mount.length)
  }
  let result = new Request(url, request)
  result.headers.set('x-yak-address', request.url)
  return result
}

/** The public address the person asked for, on the platform's zone or the
 * app's own domain. */
export let address = (request: Request): URL =>
  new URL(request.headers.get('x-yak-address') ?? request.url)

/** The app's public root, for links and payment returns. */
export let root = (request: Request): URL =>
  new URL(mounted(request), address(request))

/** Where a visitor signs in: the app's own sign-in page, `_yaks/signin` under
 * its root, which hands them back to `page`, by default the address they asked
 * for. It returns only to a page on the same host. An app on yaks.app's own
 * host uses yaks.app's login.
 *
 * Code released with `signIn(page)` still works: a page does not say where its
 * app is mounted, so it goes to yaks.app's login, which hands them back too. */
export let signIn = (
  from: Request | string | URL,
  page?: string | URL,
): string => {
  let asked = from instanceof Request ? from : null
  let own = asked && new URL('_yaks/signin', root(asked))
  let to = own && own.hostname != 'yaks.app'
    ? own
    : new URL('https://yaks.app/login')
  to.searchParams.set(
    'return',
    String(page ?? (asked ? address(asked) : from)),
  )
  return to.href
}
