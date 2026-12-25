/** Resolve a link under the app's canonical mount. */
export let appLink = (root: string, path: string): string | undefined => {
  if (path.length > 2_048 || /^[\s/\\]|^[\w+.-]+:/.test(path)) return
  let base = new URL(root)
  let link = new URL(path, base)
  if (link.origin != base.origin || !link.pathname.startsWith(base.pathname)) {
    return
  }
  let route = link.pathname.slice(base.pathname.length).split('/')[0]
  if (
    route == 'api' || route.startsWith('~') || /%2f|%5c/i.test(link.pathname)
  ) {
    return
  }
  return link.href
}
