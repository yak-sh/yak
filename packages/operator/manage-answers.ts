/**
 * How the dashboard answers a press and draws what it came to: the word a page's
 * script or the next page says, and the space a browser was last in.
 *
 * @module
 */
import { FILED } from '@yaks/api/refuse'
import type { UpdateFilter } from '@yaks/dashboard/update-rows'
import { heard, type Said, telling, unsaid } from '@yaks/platform/cookie'
import type { Directory } from '@yaks/platform/directory-client'
import { type Host, url as hostUrl } from '@yaks/platform/host'
import { MANAGE } from '@yaks/platform/routes'
import { redirect } from '@yaks/serving/api-answers'
import { lookingAhead } from '@yaks/ui/ahead'
import { AGAIN } from '@yaks/ui/navigate'
import { FRESH } from '@yaks/web/picture'
import { pickable } from './person-rows.ts'

/** What a press answered (@yaks/platform/cookie `Said`). A page's script
 * (@yaks/ux save-browser) asks for it as JSON and says it beside the button
 * it pressed, the page staying where it is; a plain form is sent on to `to`
 * with it in a one-time cookie, which that page says once and spends, as is a
 * script whose page moves (a space's new address). The address never carries
 * it. */
export let scripted = (req: Request): boolean =>
  (req.headers.get('accept') ?? '').startsWith('application/json')
export let answered = (
  req: Request,
  env: Host,
  said: Said,
  to: string = sentFrom(req, env).href,
): Response | Promise<Response> =>
  !scripted(req)
    ? telling(redirect(to, 303), said, MANAGE)
    : new URL(to).pathname == new URL(req.url).pathname
    ? Response.json({ ...said, to })
    : telling(Response.json({ ...said, to }), said, MANAGE)

/** A refusal: to a page's script, in a word; to a plain form, the page drawn
 * again saying why, with what was typed still in it. A failure of ours it
 * tells of is named as the occurrence filed for it, so the page's reporter
 * sends its trail there (@yaks/tracker/page). */
export let refusal = (
  req: Request,
  said: Said,
  draw: () => Promise<Response>,
): Response | Promise<Response> => {
  if (!scripted(req)) return draw()
  let { filed, ...told } = said
  return Response.json(told, {
    status: 400,
    headers: filed ? { [FILED]: filed } : {},
  })
}

/** What the press before this page carried to it, said once. */
export let saying = (req: Request, said?: Said): Said | null =>
  said ?? heard(req.headers.get('cookie'))
export let spend = (req: Request, res: Response): Response =>
  heard(req.headers.get('cookie')) ? unsaid(res, MANAGE) : res

/** The space `/manage` opens for a person: their own, else the first they may
 * work in. None for a person who came for somebody's app and builds nothing
 * (D-523): their account page is all yaks.app shows them. */
export let opens = async (
  dir: Directory,
  person: string,
): Promise<{ eid: string; slug: string } | undefined> =>
  await dir.owned(person) ?? (await pickable(dir, person))[0]

// Which space the side's selector holds on a page of the person's own: the
// one whose pages this browser opened last, kept in a cookie of the
// dashboard's alone, so going back from Profile to Apps returns to it.
let IN = 'yak-in'
export let inOf = (req: Request): string | undefined =>
  /(?:^|;\s*)yak-in=([a-z0-9-]+)/.exec(req.headers.get('cookie') ?? '')?.[1]
export let keptIn = (res: Response, slug: string): Response => {
  res.headers.append(
    'set-cookie',
    `${IN}=${slug}; Path=${MANAGE}; Max-Age=31536000; Secure; HttpOnly; SameSite=Lax`,
  )
  return res
}

export let sentFrom = (req: Request, env: Host): URL => {
  let at = new URL(req.url)
  return new URL(at.pathname + at.search, hostUrl(env))
}

/** Updates fetched ahead marked nothing read, and say so: the navigator asks
 * for them again once they are opened (@yaks/ui/navigate `AGAIN`). History
 * (`filter`) marks nothing read when opened either, so it is drawn as held. */
export let unread = async (
  req: Request,
  page: Promise<Response>,
  { q, archived, snoozed }: UpdateFilter,
): Promise<Response> => {
  let res = await page
  if (!lookingAhead(req) || q || archived || snoozed) return res
  let told = new Response(res.body, res)
  told.headers.set(AGAIN, '1')
  return told
}

/** Whether `req` loads a document, whose side draws the Updates badges from
 * the counts read with it (`beside`): the browser's navigation, or a kept
 * picture's fetch of the page it is replaced by (@yaks/web/picture `FRESH`).
 * Every other fetch of a page (a look ahead, the navigator's, a
 * conversation's) is laid in where the side already counts them from the
 * page graph, in the same task. */
export let loading = (req: Request): boolean =>
  !lookingAhead(req) &&
  (req.headers.get('sec-fetch-mode') == 'navigate' || req.headers.has(FRESH))

/** The space a page of the person's own was asked to hold in its side. */
export let sideChosen = (req: Request): string | null | undefined =>
  new URL(req.url).searchParams.get('space') ?? inOf(req)
