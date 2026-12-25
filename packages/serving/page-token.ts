// A sandboxed app's page token (D-37901, @yaks/platform/installs): the cookie
// authenticates the page load and nothing after it, so the page is handed a
// token sealed for this app's store and this person, which every relative URL
// it asks carries (installs.ts `tokenOf`). The router takes the cookie off any
// such request (index.ts), since the credential is in the URL and never one
// the browser attaches.
//
// It shares the browser session's revocation and expiry. The role is read
// live on every call, like the cookie's.
import { opened, seal } from '@yaks/platform/seal'
import { instrumentEid } from '@yaks/platform/instrument'
import { sha256 } from '@yaks/graph/sha256'
import { SESSION } from '@yaks/identity/browser-cookie'

type Page = {
  person: string | null
  store: string
  app?: string
  exp: number
  via?: string
  session?: string
  render?: true
}

let DAY = 24 * 60 * 60

/** When a page token dies: with the cookie that loaded the page, or, for a
 * visitor who is not signed in, a session's length from the end of today —
 * rounded, so the page's bytes (and their ETag) hold still through the day. */
export let lasting = (
  until: number | undefined,
  now: number = Date.now(),
): number => until ?? Math.ceil(now / 1000 / DAY) * DAY + SESSION

/** What a page token carries of the credential that loaded the page. */
export type Loaded = Pick<Page, 'person' | 'exp' | 'via' | 'session' | 'render'>

/** A page token: this person (or nobody) on this one app's store, until
 * `exp`. */
export let paging = (
  secret: string,
  store: string,
  app: string,
  { person, exp, via, session, render }: Loaded,
): Promise<string> =>
  seal(
    'page',
    {
      person,
      store,
      app,
      exp,
      ...(via ? { via } : {}),
      ...(session ? { session } : {}),
      ...(render ? { render } : {}),
    } satisfies Page,
    secret,
  )

/** Whether the app a page token was sealed for is attached to this store
 * (store_attach), asked only of another app's token. */
export type Reaches = (app: string) => Promise<boolean>

/** What a page token says of who is asking. */
export type Paged = {
  person: string | null
  exp: number
  attached?: true
  session?: string
  render?: true
  via: string
}

/** Whether the browser session a token was made from still stands: the
 * host's directory says. */
export type Held<E> = (
  env: E,
  credential: { person: string; via: string; session?: string; render?: true },
) => Promise<boolean>

/** Who a page token says is asking, or null for anything but a live token
 * sealed for this store, or for an app `reaches` says is attached to it.
 * Any other app's token fails here, whoever holds it. `attached` says the
 * token is another app's. */
export let pagedBy = <E extends { SESSION_SECRET?: string }>(
  held: Held<E>,
) =>
async (
  sealed: string,
  env: E,
  store: string,
  reaches?: Reaches,
  now: number = Date.now(),
): Promise<Paged | null> => {
  if (!env.SESSION_SECRET) return null
  let p = await opened<Page>('page', sealed, env.SESSION_SECRET)
  if (!p || typeof p.exp != 'number') return null
  let attached = p.store != store
  if (
    attached &&
    !(typeof p.app == 'string' && reaches && await reaches(p.app))
  ) return null
  if (p.exp * 1000 <= now) return null
  if (
    p.person && !await held(env, {
      person: p.person,
      via: p.via ?? `page:${sha256(sealed)}`,
      session: p.session,
      ...(p.render === true ? { render: true as const } : {}),
    })
  ) return null
  return {
    person: typeof p.person == 'string' ? p.person : null,
    exp: p.exp,
    ...(attached ? { attached: true as const } : {}),
    ...(p.session ? { session: p.session } : {}),
    ...(p.render === true ? { render: true as const } : {}),
    via: instrumentEid(
      typeof p.via == 'string' && p.via ? p.via : `page:${sha256(sealed)}`,
    ),
  }
}
