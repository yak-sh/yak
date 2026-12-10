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

/** The app's public root, for links and payment returns. */
export let root = (request: Request): URL =>
  new URL(
    mounted(request),
    request.headers.get('x-yak-address') ?? request.url,
  )
