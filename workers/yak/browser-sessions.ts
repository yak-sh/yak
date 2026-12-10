import { identityEid } from '@yaks/graph/identity'
import { instrumentEid } from '@yaks/platform/instrument'
import { placeOf, type Whereabouts } from '@yaks/platform/place'
import { type Directory, directoryAt } from './directory.ts'
import type { Env } from './env.ts'
import type { Claims } from '@yaks/platform/token'
import type { Bundle } from '@yaks/graph'
import { background, caught } from '@yaks/workerd/defects'

export type BrowserSession = {
  eid: string
  person: string
  via: string
  until: string
  agent: string
  /** Where its network placed it, when it said. */
  place?: string
  /** When it signed in. */
  at?: string
}
export type SessionSeed = Omit<BrowserSession, 'person' | 'at'>

/** What a request says of the browser that sent it. */
export let seen = (req: Request & { cf?: Whereabouts }) => ({
  agent: (req.headers.get('user-agent') ?? 'Browser').slice(0, 300),
  place: placeOf(req.cf ?? {}),
})

export let sessionRow = (seed: SessionSeed, person: string): Bundle => ({
  entity: { eid: seed.eid },
  browser_session: {
    person,
    via: instrumentEid(seed.via),
    until: seed.until,
    agent: seed.agent,
    ...seed.place ? { place: seed.place } : {},
  },
})

/** Old cookies and page tokens find the same session before they name a row. */
export let prior = (person: string, via: string) =>
  identityEid('browser_session', [person, instrumentEid(via)])

export let sessionId = (claims: Claims & { via: string }) =>
  claims.session ?? prior(claims.person, claims.via)

/** A browser credential as the directory weighs it: its person, the
 * instrument it came in on, the session row it names, and whether it is a
 * sign-in lent to one render (lib/token.ts `render`), rowless by design. */
export type Credential = {
  person: string
  via: string
  session?: string
  render?: true
}

/** Why a browser's session is not `person`'s now, as the directory says
 * it, or null while it is. Signing out everywhere ends every rowless copy
 * sealed before session rows; a render's sign-in is rowless because it is
 * never a session, so only its person's standing ends it. */
export let unheld = async (
  env: Env,
  { person, via, session, render }: Credential,
  dir: Directory = directoryAt(env),
): Promise<string | null> => {
  let { cancelled, ended, present, session: kept } = await dir
    .browserSession(
      session ?? prior(person, via),
      person,
    )
  return !present
    ? 'the directory has no such person'
    : cancelled
    ? 'it was signed out'
    : !session && !render && ended
    ? 'its person signed out everywhere'
    : !kept
    ? session ? 'the directory has no row for it' : null
    : kept.person != person
    ? 'its row names someone else'
    : Date.parse(String(kept.until)) <= Date.now()
    ? `it ended at ${kept.until}`
    : null
}

export let held = async (
  env: Env,
  credential: Credential,
  dir?: Directory,
) => !await unheld(env, credential, dir)

export let keep = async (
  env: Env,
  req: Request,
  claims: Claims & { via: string; session: string },
) => {
  // Where their connection places them as they sign in (located.ts).
  background(
    import('./located.ts').then(({ connected }) =>
      connected(env, claims.person, req)
    ).catch((e) => caught(e, { request: 'sign-in located' })),
  )
  await directoryAt(env).stamp({
    entities: [
      sessionRow({
        eid: claims.session,
        via: claims.via,
        until: new Date(claims.exp * 1000).toISOString(),
        ...seen(req),
      }, claims.person),
    ],
  })
}

/** Keep the cancellation until every pre-migration copy could have expired. */
let ending = (session: BrowserSession): Bundle[] => {
  let ids = new Set([session.eid, prior(session.person, session.via)])
  return [...ids].map((eid) => ({
    entity: { eid },
    browser_session: {
      person: session.person,
      via: session.via,
      until: session.until,
      agent: session.agent,
    },
    cancelled: {},
  }))
}

export let end = (env: Env, session: BrowserSession) =>
  directoryAt(env).stamp({ entities: ending(session) })

export let browsers = (env: Env, person: string) =>
  directoryAt(env).browserSessions(person)

/** Cancel every held browser and all rowless legacy copies in one write. */
export let ended = (person: string, all: BrowserSession[]): Bundle[] => [
  { entity: { eid: person }, sessions_ended: {} },
  ...all.flatMap(ending),
]

export let endAll = async (env: Env, person: string) => {
  await directoryAt(env).stamp({
    entities: ended(person, await browsers(env, person)),
  })
}
