/** How a site's sign-in form is filled from the vault. */
export type Login = {
  path: string
  form: string
  submit: string
  username: string
  password: string
  button: string
  /** Exact HTTPS endpoint a scripted form posts to. Native forms stay on
   * the page's origin and POST to submit. */
  endpoint?: string
  /** An enrolled follow-up request made only during a scripted sign-in. */
  follow?: { method: 'POST' | 'PATCH'; url: string }
}

/** An enrolled site. Only its top-level pages are interactive. The driver
 * does not expose credentialed pages as observations or accept agent actions
 * on them. A site without `login` has nothing to sign in to: a run opens on
 * its first page. */
export type Site = {
  origin: string
  dependencies?: readonly string[]
  pages: readonly string[]
  login?: Login
  challenge?: {
    path: string
    submit: string
    /** A visible prompt when verification shares another step’s address. */
    marker?: string
  }
  signedIn: {
    path: string
    marker: string
    cookies: readonly string[]
    storage?: readonly string[]
  }
}

/** A site with a sign-in form to fill. */
export type SignInSite = Site & { login: Login }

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

export type SignInState = {
  cookies: Cookie[]
  storage?: Record<string, string>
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
  submitting = false,
): boolean => {
  let path = destination(site, url)
  if (top) {
    if (method == 'POST') {
      return path != null &&
        ((!!site.login && !site.login.endpoint &&
          path == site.login.submit) ||
          path == site.challenge?.submit)
    }
    return method == 'GET' && path != null &&
      (site.pages.includes(path) || path == site.login?.path ||
        path == site.challenge?.path || path == site.signedIn.path)
  }
  if (navigation) return false
  if (submitting) {
    let { endpoint, follow } = site.login ?? {}
    if (url == endpoint && (method == 'POST' || method == 'OPTIONS')) {
      return true
    }
    if (
      url == follow?.url && (method == follow.method || method == 'OPTIONS')
    ) {
      return true
    }
  }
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
    path != site.login?.path && path != site.challenge?.path
}
