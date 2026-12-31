// What the doors under an app's `/api/` are asked and answer: the ask itself,
// its refusals, and which requests cost nothing to admit.
import type { Host } from '@yaks/platform/host'
import { FILED, REFUSED } from '@yaks/api/headers'
import { addressed } from '@yaks/blob'
import { CHECK } from '@yaks/browser/checking'
import { type Who } from '@yaks/platform/caller'
import { type Directory } from '@yaks/platform/directory-client'
import { type App, type Space } from '@yaks/platform/directory-types'
import { bearing } from '@yaks/platform/routes'
import { carrying } from './answers.ts'
import { fixed } from './kept.ts'
import { appSignIn } from './page-corner.ts'
import { splashAsked } from './splash.ts'
import { json, MEMBER, SAYS, WAITING } from '@yaks/tracker/refused'
import { flood } from '@yaks/tracker/report'
import { type Senders } from '@yaks/tracker/report-audience'
import { classed } from '@yaks/visits/visitor'
import { failing, refusing } from '@yaks/workerd/defects'
import { type Limiter, source, within } from '@yaks/workerd/rate'

/** An app's platform door, within its /api/ prefix. */
export type Asked<E> = {
  env: E
  req: Request
  path: string
  space: Space
  app: App
  who: Who
  /** the refusal `what` names, saying `says` where its own sentence would
   * leave out why */
  refuse: (what?: string, says?: string) => Promise<Response>
  json: (status: number, code: string, says?: string) => Response
}

/** An app door, or null when the path belongs elsewhere. */
export type Answer<E> = (
  asked: Asked<E>,
) => Promise<Response | null> | Response | null

export let senders: Senders = { classed, own: bearing, check: CHECK }

// Reports per app per minute (@yaks/tracker/report `flood`): a page in a
// render loop that throws every frame must not write a thousand entities a
// second.
let over = flood(30)

export let flooding = (space: Space, app: App): boolean =>
  over(`${space.eid}/${app.eid}`)

/** A visitor sending a form's file, at a store's API `path`: whole at
 * `/blob`, or in parts at the file's SHA-256 (@yaks/blob/routes). */
export let formFile = (path: string, req: Request): boolean =>
  (req.method == 'POST' || req.method == 'PUT') &&
  /^\/blob(?:\/[0-9a-f]{64}(?:\/\d+)?)?$/.test(path) &&
  new URL(req.url).searchParams.has('form')

// The form door's paths, whose forms are the app's own whoever asks.
export let formPath = (path: string, req: Request): boolean =>
  path.startsWith('/api/form/') ||
  path.startsWith('/api/') && formFile(path.slice('/api'.length), req)

// Whether the owner already let `person` in and an invitation waits for them
// to accept (invite.ts), which is what a refusal then tells them
// (@yaks/tracker/refused `WAITING`).
export let waiting = async (
  dir: Pick<Directory, 'invite'>,
  space: Space,
  app: App,
  person: string,
  what: string,
): Promise<boolean> => {
  let [mine, all] = await Promise.all([
    dir.invite(app.eid, person),
    dir.invite(space.eid, person),
  ])
  let held = mine ?? all
  return !!held && (what == 'not_a_reader' || held.role != 'viewer')
}

/** What a signed-in person is told when an app refuses them: the click in
 * their letter if the owner already let them in, else who can let them in. */
export let refusedSaid = async (
  dir: Parameters<typeof waiting>[0],
  space: Space,
  app: App,
  person: string,
  what: string,
): Promise<string> =>
  await waiting(dir, space, app, person, what) ? WAITING : MEMBER[what]

/** Whether a page asking who is looking (`/who`) hears that an invitation
 * waits for them: signed in, unable to write here, and let in by the owner,
 * so the page can say so before they type. */
export let invitedHere = async (
  dir: Parameters<typeof waiting>[0],
  space: Space,
  app: App,
  person: string | null,
  mayRead: boolean,
  mayPost: boolean,
): Promise<boolean> =>
  !!person && !mayPost &&
  !!await waiting(
    dir,
    space,
    app,
    person,
    mayRead ? 'not_a_writer' : 'not_a_reader',
  )

// A refusal, or a store's answer it relays, keeps its HTTP status through the
// page's error envelope, and the wait it asks for. A failure raised here is
// reported with the door's tags and thrown on, never answered as the page's
// mistake (defects.ts `refusing`).
export let rejection = (
  error: unknown,
  tags: Record<string, string>,
  hint?: string,
): Response => {
  // Reported first, so the answer can say it is on file.
  let status = refusing(error, tags)
  return Response.json({
    error: {
      code: 'refused',
      message: hint ?? (error instanceof Error ? error.message : String(error)),
      ...(error instanceof Error ? { name: error.name } : {}),
      ...(error instanceof Error && 'partial' in error && error.partial === true
        ? { partial: true }
        : {}),
    },
  }, { status, headers: carrying(error) })
}

// A store's answer read as `read` reads it, or, where it refused, the answer
// itself to relay as it came: its status, and a stopped store's wait.
export let readOr = <T>(
  read: (res: Response) => Promise<T>,
): (res: Response) => Promise<{ read: T } | { failed: Response }> =>
async (
  res: Response,
): Promise<{ read: T } | { failed: Response }> =>
  res.ok
    ? { read: await read(res) }
    : { failed: new Response(await res.text(), res) }

// The refusal a mistake was judged by, telling the page's reporter what came
// of it: on file under `key` (`FILED`), or nobody's break (`REFUSED`), such as
// a query typed into the console.
export let judged = (
  answer: Response,
  key: string | false | undefined,
): Response => {
  if (key) {
    answer.headers.set('x-yak-repair', key)
    answer.headers.set(FILED, '1')
  } else if (answer.status < 500) answer.headers.set(REFUSED, '1')
  return answer
}

export let redirect = (to: string, status: number = 302): Response =>
  new Response(null, { status, headers: { location: to } })

/** Whether a request reads one of the app's files by its address: an upload
 * (`/api/blob/<sha>` or `/api/blob/<sha>/<representation>`), a release's
 * asset (`/api/assets/<release>/<path>`), a platform module its pages
 * import (@yaks/serving/kept `fixed`) or an image of its splash, which an
 * iPhone asks for a few dozen of at once. Bytes, not the app's data. */
let fileRead = (req: Request, path: string) =>
  (req.method == 'GET' || req.method == 'HEAD') &&
  (path.startsWith('/api/blob/')
    ? !!addressed(path.slice('/api/blob/'.length))
    : fixed(path) || !!splashAsked(path.slice('/api'.length)))

/** Whether a request is one part of an upload in parts (`PUT
 * /api/blob/<sha>/<n>`, @yaks/blob/routes). A part goes to the bucket and
 * never to the store, and only after the upload's begin, which is counted,
 * said how many bytes it is. */
let partSent = (req: Request, path: string) =>
  req.method == 'PUT' && /^\/api\/blob\/[0-9a-f]{64}\/[1-9]\d*$/.test(path)

/** Whether the API door admits a request before any store traffic. Addressed
 * files are static reads, even when this stranger has exhausted API_RATE, and
 * an upload's parts are not counted: guests on one venue's Wi-Fi share one
 * address, and each photo is counted once, at its begin. */
export let apiAllowed = (
  req: Request,
  path: string,
  person: string | null,
  itself: boolean,
  limit: Limiter | undefined,
): Promise<boolean> =>
  itself || person || fileRead(req, path) || partSent(req, path)
    ? Promise.resolve(true)
    : within(limit, source(req), failing('rate limit'))

export let apiAsk = <E extends Host>(
  req: Request,
  env: E,
  dir: Pick<Directory, 'invite'>,
  space: Space,
  app: App,
  path: string,
  who: Who,
): Asked<E> => ({
  req,
  env,
  path,
  space,
  app,
  who,
  json,
  refuse: async (what = 'not_a_writer', says) =>
    who.person
      ? json(
        403,
        what,
        says ?? await refusedSaid(dir, space, app, who.person, what),
      )
      : json(
        401,
        what,
        says ?? SAYS[what],
        appSignIn(req, env, app, true),
      ),
})
