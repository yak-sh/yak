/** An enrolled site. Only its top-level pages are interactive. The driver
 * does not expose credentialed pages as observations or accept agent actions
 * on them. */
export type Site = {
  origin: string
  dependencies?: readonly string[]
  pages: readonly string[]
  login: {
    path: string
    form: string
    submit: string
    username: string
    password: string
    button: string
  }
  challenge?: { path: string; submit: string }
  signedIn: { path: string; marker: string; cookies: readonly string[] }
}

export type Credential = { username: string; password: string }

export type Cookie = {
  name: string
  value: string
  path: string
  expires: number
  secure: true
  httpOnly: true
  sameSite?: 'Strict' | 'Lax' | 'None'
}

export let allowedHosts = (site: Site): string[] => [
  new URL(site.origin).hostname,
  ...new Set(
    (site.dependencies ?? []).map((origin) => new URL(origin).hostname),
  ),
]

/** The exact HTTPS origin and path matter even with a hostname guardrail. */
export let destination = (site: Site, url: string): string | undefined => {
  try {
    let to = new URL(url)
    if (
      to.protocol == 'https:' && to.origin == site.origin &&
      !to.username && !to.password && !to.search && !to.hash
    ) return to.pathname
  } catch {
    return
  }
}

export let requestAllowed = (
  site: Site,
  url: string,
  method: string,
  top: boolean,
  navigation: boolean,
): boolean => {
  let path = destination(site, url)
  if (top) {
    if (method == 'POST') {
      return path != null &&
        (path == site.login.submit || path == site.challenge?.submit)
    }
    return method == 'GET' && path != null &&
      (site.pages.includes(path) || path == site.login.path ||
        path == site.challenge?.path || path == site.signedIn.path)
  }
  if (navigation) return false
  if (method != 'GET' && method != 'HEAD') return false
  try {
    let target = new URL(url)
    return target.protocol == 'https:' && !target.username &&
      !target.password &&
      (target.origin == site.origin ||
        (site.dependencies ?? []).includes(target.origin))
  } catch {
    return false
  }
}

export let readable = (site: Site, url: string): boolean => {
  let path = destination(site, url)
  return path != null &&
    (site.pages.includes(path) || path == site.signedIn.path) &&
    path != site.login.path && path != site.challenge?.path
}
