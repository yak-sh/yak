// A look (T-8024): the platform admin opens a page of the platform owner's in
// Cloudflare's browser, to see a page they called broken as they see it. It
// is never the owner's own sign-in (browse-door.ts, T-2254): the browse door seals
// a render's sign-in for them, which lives ten minutes, is never kept as a
// browser or slid into a session, and is recorded as the admin's act each
// time it is sealed. The cookie is the apex's own, so no space's host, app
// worker or page token ever sees it.
//
// What it may do is the session's, kept at the gateway before any part runs
// (`refusal`): it reads, on the apex, in a space the owner owns, and every
// other request is refused, whatever the page or a step in the browser asks.
// A write, a send and a spend all arrive as something other than a plain
// read: a POST, a socket, a sign-in, admin or invitation door, or a voice
// asked for by its query.
import { REFUSED } from '@yaks/api/headers'
import { ADMIN as ADMIN_BOT, isFleetAddress } from '@yaks/platform/bots'
import { apex } from '@yaks/platform/host'
import { ADMIN, HANDOFF, hostOf, LOGOUT, MANAGE } from '@yaks/platform/routes'
import { SLUG } from '@yaks/platform/names'
import { sign } from '@yaks/identity/token'
import type { Directory } from '@yaks/platform/directory-client'
import type { Keeping } from '@yaks/identity/browser-cookie'
import { recorded } from './action.ts'

/** What a look asks of the directory. */
export type LookDirectory = Pick<
  Directory,
  'platform' | 'owners' | 'known' | 'personAt' | 'space' | 'role'
>

/** How long a look's sign-in lasts, in seconds: one visit's worth. */
export let LOOK: number = 10 * 60

/** Whom a look shows a page to: the platform space's one owner who is a
 * person, never a bot, or null when the platform has none or several. */
export let lookedAt = async (dir: LookDirectory): Promise<string | null> => {
  let meta = await dir.platform()
  if (!meta) return null
  let owners = await dir.owners(meta)
  let people = await Promise.all(
    owners.map(async (p) =>
      isFleetAddress((await dir.known(p))?.email ?? '') ? null : p
    ),
  )
  let found = people.filter((p) => p != null)
  return found.length == 1 ? found[0] : null
}

/** A look's sign-in, sealed for the admin bot `by` and recorded as theirs
 * through `write` before it is handed over; null when the record could not be written. */
export let lookFor = async (
  env: Keeping,
  dir: LookDirectory,
  by: string,
  write: Parameters<typeof recorded>[0],
  record: typeof recorded = recorded,
): Promise<{ person: string; token: string } | null> => {
  if (by != await dir.personAt(ADMIN_BOT)) return null
  let person = await lookedAt(dir)
  if (!person || !env.SESSION_SECRET) return null
  let wrote = await record(write, { person: by }, {
    operation: 'look',
    target: person,
  })
  if (!wrote) return null
  let token = await sign({
    person,
    space: null,
    exp: Math.floor(Date.now() / 1000) + LOOK,
    render: true,
    look: by,
  }, env.SESSION_SECRET)
  return { person, token }
}

// The doors a look never opens: signing in or out, consenting, the platform's
// admin pages, invitations, the connector, the apex's own APIs, and the
// Operator panel, whose ticket an app's host would take for a writer's.
let CLOSED = [
  ADMIN,
  '/_operator-panel',
  '/login',
  LOGOUT,
  '/invite',
  '/oauth',
  '/authorize',
  '/mcp',
  '/api',
  '/space',
  '/tv',
  HANDOFF,
]
// Query words that make a page speak, at the space's expense.
let SPENDS = ['sample', 'voice']

let under = (path: string, door: string) =>
  path == door || path.startsWith(`${door}/`)

/// spaceIn('/ada/updates') -> 'ada'
/// spaceIn('/manage/ada/operator') -> 'ada'
/// spaceIn('/manage/account/profile') -> null
/// spaceIn('/') -> null
/** The slug a page of the apex could name a space by: its first segment, or
 * the one after Manage. Whether a space has it is the directory's to say. */
export let spaceIn = (path: string): string | null => {
  let [, first = '', second = ''] = path.split('/')
  let slug = first == MANAGE.slice(1) ? second : first
  return slug && slug != 'account' && SLUG.test(slug) ? slug : null
}

let refused = (message: string) =>
  Response.json({ error: { code: 'look', message } }, {
    status: 403,
    // A HEAD's answer has no body to say it in.
    headers: { [REFUSED]: '1' },
  })

/** Why the gateway answers this request of a look with a refusal, or null
 * when it is a read the look may make. */
export let refusal = async (
  req: Request,
  env: Keeping,
  dir: LookDirectory,
  person: string,
): Promise<Response | null> => {
  let url = new URL(req.url)
  if (hostOf(req, env) != apex(env)) {
    return refused(`A look reads pages of ${apex(env)} alone.`)
  }
  if (req.method != 'GET' && req.method != 'HEAD') {
    return refused('A look reads: it never writes, sends or spends.')
  }
  if (req.headers.get('upgrade')) {
    return refused('A look reads each page once and holds no socket open.')
  }
  if (CLOSED.some((door) => under(url.pathname, door))) {
    return refused(`A look never opens ${url.pathname}.`)
  }
  if (SPENDS.some((word) => url.searchParams.has(word))) {
    return refused('A look never asks for a voice, which the space pays for.')
  }
  let slug = spaceIn(url.pathname)
  if (!slug) return null
  let space = await dir.space(slug)
  if (!space || await dir.role(space, person) == 'owner') return null
  return refused(`A look reads only spaces its person owns, and not ${slug}.`)
}
