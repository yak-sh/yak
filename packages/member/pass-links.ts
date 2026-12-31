// A pass is a link to one app that lets whoever holds it read some of its rows,
// change some, or upload a number of files there, for a time: a guest's way into one album,
// scanned from a QR code, without an account (@yaks/member/passes says what it
// opens). The kernel checks it, never the app's own code:
//
//   1. The app's owner or editor writes a `pass{read, write, uploads, from,
//      until}` row and asks for its link, `<app>/_pass/<token>/<page>`, the token
//      sealed for this app and this pass alone.
//   2. Opening the link keeps the pass in the browser's `yak_pass` cookie for
//      the app's path, beside any it held, and sends it to the page.
//   3. On every request after, the passes the cookie names that still work
//      (their rows, read live, are the only truth) give a browser that holds
//      nothing else on the app a viewer's standing, its reads and writes
//      held to what the passes name and its uploads to each pass's count.
//
// A browser drops a pass it holds with `DELETE <app>/api/pass/<pass>`.
// Deleting the row ends the pass at once; changing `until` moves its end.
import { type Bundle, type Comp } from '@yaks/graph'
import { PASS, passLeft, passOpen } from './passes.ts'
import { type Built, line } from '@yaks/query'
import { cookieValue } from '@yaks/platform/cookie'
import { opened, seal } from '@yaks/platform/seal'

/** The cookie a browser's passes on one app ride in, under the app's path. */
export let PASS_COOKIE = 'yak_pass'

/** The most passes one browser keeps on one app: a newer one pushes out the
 * oldest. */
export let MOST = 8

// What the token seals: the app it is for, and the passes it holds.
type Held = { a: string; p: string[] }

/** A token holding `passes` on `app`: a pass's link holds one, and a
 * browser's cookie the ones it has opened. */
export let passToken = (
  secret: string,
  app: string,
  passes: string[],
): Promise<string> => seal('pass', { a: app, p: passes } satisfies Held, secret)

/** The passes a token holds on `app`, or none: a token sealed for another
 * app, or by nobody, holds nothing here. */
export let passesIn = async (
  secret: string,
  app: string,
  token: string,
): Promise<string[]> => {
  let held = await opened<Held>('pass', token, secret)
  return held?.a == app && Array.isArray(held.p)
    ? held.p.filter((p) => typeof p == 'string' && !!p)
    : []
}

/** The passes a request's cookie holds on `app`. */
export let passesHeld = (
  req: Request,
  secret: string,
  app: string,
): Promise<string[]> => {
  let token = cookieValue(req.headers.get('cookie'), PASS_COOKIE)
  return token ? passesIn(secret, app, token) : Promise.resolve([])
}

/** The passes a browser keeps after opening `pass`: it first, then the rest
 * it held, at most {@link MOST}.
 *
 * ```ts
 * import { passesAfter } from '@yaks/member/pass-links'
 * import { assertEquals } from '@std/assert'
 * assertEquals(passesAfter(['a', 'b'], 'b'), ['b', 'a'])
 * assertEquals(passesAfter('abcdefgh'.split(''), 'z').join(''), 'zabcdefg')
 * ```
 */
export let passesAfter = (held: string[], pass: string): string[] =>
  [pass, ...held.filter((p) => p != pass)].slice(0, MOST)

/** The Set-Cookie value that keeps a browser's passes under the app's path. */
export let passCookie = (token: string, path: string) =>
  `${PASS_COOKIE}=${token}; Path=${path}; Max-Age=${
    400 * 24 * 3600
  }; Secure; HttpOnly; SameSite=Lax`

/** What a path below the app's mount opens, where it is a pass's link: the
 * token, and the page to land on.
 *
 * ```ts
 * import { passOpening } from '@yaks/member/pass-links'
 * import { assertEquals } from '@std/assert'
 * assertEquals(passOpening('/_pass/abc.def/camera'), { token: 'abc.def', page: 'camera' })
 * assertEquals(passOpening('/_pass/abc.def'), { token: 'abc.def', page: '' })
 * assertEquals(passOpening('/camera'), null)
 * ```
 */
export let passOpening = (path: string): {
  token: string
  page: string
} | null => {
  let m = /^\/_pass\/([\w-]+\.[\w-]+)(?:\/(.*))?$/.exec(path)
  return m ? { token: m[1], page: m[2] ?? '' } : null
}

/** A pass's link: its token below the app's own address, then the page it
 * opens on, relative to the app's root. */
export let passLink = async (
  secret: string,
  app: string,
  root: string,
  pass: string,
  page = '',
) =>
  `${root.endsWith('/') ? root : `${root}/`}_pass/${await passToken(
    secret,
    app,
    [pass],
  )}/${page.replace(/^\/+/, '')}`

/** How a door reads an app's own rows, trusted. */
export type Rows = (line: Built) => Promise<Bundle[]>

/** The pass rows among `passes`, read in the app's store. */
export let passRows = (read: Rows, passes: string[]): Promise<Bundle[]> =>
  passes.length ? read(line`.entity.eid=${passes}&?pass`) : Promise.resolve([])

/** Which of `passes` work at `now`, in the order held. */
export let working = (
  rows: Bundle[],
  passes: string[],
  now: number,
): string[] => {
  let open = new Set(
    rows.filter((r) => passOpen(r[PASS] as Comp | undefined, now)).map((r) =>
      r.entity.eid
    ),
  )
  return passes.filter((p) => open.has(p))
}

/** What one browser may still do with its passes: each working pass's
 * uploads left, given how many it has uploaded with each already. */
export type Standing = {
  pass: string
  /** whether it lets its holder change any rows */
  writes: boolean
  uploads: number
  left: number
  until: string | null
}

/** The standing each working pass gives one browser, `used` counting the
 * files it has uploaded with that pass. */
export let standings = (
  rows: Bundle[],
  passes: string[],
  used: (pass: string, uploads: number) => Promise<number>,
  now: number,
): Promise<Standing[]> =>
  Promise.all(
    working(rows, passes, now).map(async (eid) => {
      let pass = rows.find((r) => r.entity.eid == eid)![PASS] as Comp
      let uploads = typeof pass.uploads == 'number' ? pass.uploads : 0
      return {
        pass: eid,
        writes: typeof pass.write == 'string',
        uploads,
        left: uploads ? passLeft(pass, await used(eid, uploads)) : 0,
        until: typeof pass.until == 'string' ? pass.until : null,
      }
    }),
  )

/** The files one browser uploaded with a pass, as many as `limit`: what its
 * count is kept by (`attachment{pass}`, the browser's `created.via`). */
export let uploadedWith = (pass: string, via: string, limit: number): Built =>
  line`.attachment.pass=${pass}&.created.via=${via}&.limit=${limit}`
