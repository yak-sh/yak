// A browser's sign-in as a directory row: kept as it signs in, weighed on each
// request, and ended by its person. A host lends the directory the rows are in.
import {
  type BrowserSession,
  ended,
  ending,
  prior,
  sessionRow,
  type SessionSeed,
} from './browser-session-rows.ts'
import { placeOf, type Whereabouts } from './place.ts'
import type { Claims } from './token.ts'
import type { Directory } from '@yaks/platform/directory-client'
import { background, caught } from '@yaks/workerd/defects'

/** What a request says of the browser that sent it. */
export let seen = (
  req: Request & { cf?: Whereabouts },
): Pick<SessionSeed, 'agent' | 'place'> => ({
  agent: (req.headers.get('user-agent') ?? 'Browser').slice(0, 300),
  place: placeOf(req.cf ?? {}),
})

/** The session row a cookie's claims name. */
export let sessionId = (claims: Claims & { via: string }): string =>
  claims.session ?? prior(claims.person, claims.via)

/** A browser credential as the directory weighs it: its person, the
 * instrument it came in on, the session row it names, and whether it is a
 * sign-in lent to one render (token.ts `render`), rowless by design. */
export type Credential = {
  person: string
  via: string
  session?: string
  render?: true
}

/** The one read that weighs a session. */
export type Sitting = Pick<Directory, 'browserSession'>

/** What a host lends browser sessions. */
export type BrowserSessionHost<E> = {
  directory: (
    env: E,
  ) => Pick<Directory, 'browserSession' | 'browserSessions' | 'stamp'>
  /** note where a person's connection places them as they sign in */
  connected: (env: E, person: string, req: Request) => Promise<void>
}

/** A person's browser sessions, over the directory a host lends. */
export type BrowserSessions<E> = {
  unheld: (
    env: E,
    credential: Credential,
    dir?: Sitting,
  ) => Promise<string | null>
  held: (env: E, credential: Credential, dir?: Sitting) => Promise<boolean>
  keep: (
    env: E,
    req: Request,
    claims: Claims & { via: string; session: string },
  ) => Promise<void>
  end: (env: E, session: BrowserSession) => Promise<unknown>
  browsers: (env: E, person: string) => Promise<BrowserSession[]>
  endAll: (env: E, person: string) => Promise<void>
}

/** Browser sessions over what a host lends. */
export let browserSessionsOf = <E>(
  host: BrowserSessionHost<E>,
): BrowserSessions<E> => {
  /** Why a browser's session is not `person`'s now, as the directory says
   * it, or null while it is. Signing out everywhere ends every rowless copy
   * sealed before session rows; a render's sign-in is rowless because it is
   * never a session, so only its person's standing ends it. */
  let unheld = async (
    env: E,
    { person, via, session, render }: Credential,
    dir: Sitting = host.directory(env),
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

  let held = async (
    env: E,
    credential: Credential,
    dir?: Sitting,
  ) => !await unheld(env, credential, dir)

  let keep = async (
    env: E,
    req: Request,
    claims: Claims & { via: string; session: string },
  ) => {
    // Where their connection places them as they sign in.
    background(
      host.connected(env, claims.person, req)
        .catch((e) => caught(e, { request: 'sign-in located' })),
    )
    await host.directory(env).stamp({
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

  let end = (env: E, session: BrowserSession) =>
    host.directory(env).stamp({ entities: ending(session) })

  let browsers = (env: E, person: string) =>
    host.directory(env).browserSessions(person)

  let endAll = async (env: E, person: string) => {
    await host.directory(env).stamp({
      entities: ended(person, await browsers(env, person)),
    })
  }

  return { unheld, held, keep, end, browsers, endAll }
}
