// Request-scoped authority for an app worker's store and files doors.
import { sha256 } from '@yaks/graph/sha256'
import type { Who } from '@yaks/platform/caller'
import type { App, Role } from '@yaks/platform/directory-types'
import { instrumentEid } from '@yaks/platform/instrument'
import { GRANT } from '@yaks/platform/routes'
import { opened, seal } from '@yaks/platform/seal'

// Long enough for an app's worker to answer, short enough that a grant that
// leaks is worth nothing by the time anyone has it.
let LIFE = 60

type Grant = {
  service?: Who['service']
  policy?: number
  store: string
  person: string | null
  role: Role | null
  roles?: string[]
  // The passes the visitor stood by, which the door checks again.
  passes?: string[]
  via?: string
  // On the app's own grant, the visitor its worker answers (`owning`).
  visitor?: Visitor
  exp: number
}

/** The visitor a worker's grant was minted while answering: their browser
 * (`via`), the person signed in on it, and how that browser first came to
 * the app (@yaks/visits/arrival `packed`). */
export type Visitor = { via: string; person: string | null; arrived?: string }

// The visitor an app's worker acts as, for one minute, on one store.
export let granting = (
  secret: string,
  store: string,
  who: Who,
  policy?: number,
  visitor?: Visitor,
): Promise<string> =>
  seal(
    'visit',
    {
      store,
      ...(policy == null ? {} : { policy }),
      ...(who.service ? { service: who.service } : {}),
      person: who.person,
      // A pass's standing is the pass's, never a role that outlives it.
      role: who.passes?.length ? null : who.role,
      ...(who.passes?.length ? { passes: who.passes } : {}),
      ...(who.roles ? { roles: who.roles } : {}),
      ...(who.via ? { via: who.via } : {}),
      ...(visitor ? { visitor } : {}),
      exp: Math.floor(Date.now() / 1000) + LIFE,
    } satisfies Grant,
    secret,
  )

// The app acting as itself, for the same minute, on the same one store: the
// app entity as the actor, at `editor`, which is what puts it past its own
// `access` mode and no further — the two rules @yaks/member keeps for an
// editor still hold, so `env.APP` writes the app's data and never its roster
// (@yaks/member `guarding`, `governs`). The eid comes from the directory's own
// row for the app, never from the request. It names the visitor the worker
// answers too, whose store a write on a stranger's sample goes to.
export let owning = (
  secret: string,
  store: string,
  app: App,
  visitor?: Pick<Who, 'person' | 'via' | 'arrived'>,
): Promise<string> =>
  granting(
    secret,
    store,
    { person: app.eid, role: 'editor', via: app.eid },
    app.policy,
    visitor?.via
      ? {
        via: visitor.via,
        person: visitor.person,
        ...visitor.arrived ? { arrived: visitor.arrived } : {},
      }
      : undefined,
  )

/** Whether this caller is the app acting as itself rather than as its visitor
 * — the app entity is not a person, so nothing asks the directory to name it
 * and nothing writes a person row for it (graph.ts `#vouching`). Only the
 * kernel's own `owning` grant can say this: a person's eid is never an app's. */
export let itsApp = (who: Who | null, app: App): boolean =>
  !!who && who.person == app.eid

// The grant an app's worker came back holding, while it lasts: null for none,
// a forged one or an expired one.
let held = async (req: Request, secret: string | undefined) => {
  let sealed = req.headers.get(GRANT)
  if (!sealed || !secret) return null
  let g = await opened<Grant>('visit', sealed, secret)
  return g && g.exp * 1000 > Date.now() ? g : null
}

/** The store a worker's grant was minted for and the visitor it answered,
 * whoever the grant names: the door asks it before `granted`, since a
 * stranger's visit is served from a store that is not the app's own
 * (@yaks/visits/visits `revisited`), and their first write there gives them
 * one (visit.ts `born`). */
export let grantedStore = async (
  req: Request,
  secret: string | undefined,
): Promise<{ store: string; visitor: Visitor | null } | null> => {
  let g = await held(req, secret)
  if (!g) return null
  let visitor = g.visitor ??
    (g.via ? { via: g.via, person: g.person ?? null } : null)
  return { store: g.store, visitor }
}

// Who this request is, when it is an app's own worker coming back through
// its scoped doors — and null for anything else: no header, a forged or
// expired one, or one minted for a store that is not this app's. The app door
// refuses a presented grant that failed, so it never falls back to a visitor.
//
// A grant names the directory revision its role was read at. The revision is
// the whole directory's, and any write anywhere moves it — a file upload's
// usage, another space's member — so a grant read at another revision is not
// refused for that alone: `seat` reads the person's role now, and the grant
// stands at that role, so a seat removed since is still revoked. Without
// `seat`, a grant from another revision is refused.
export let granted = async (
  req: Request,
  secret: string | undefined,
  store: string,
  policy?: number,
  seat?: (person: string) => Promise<Role | null>,
): Promise<Who | null> => {
  let g = await held(req, secret)
  if (!g || g.store != store) return null
  let sealed = req.headers.get(GRANT)!
  let role = g.role ?? null
  let via = g.visitor?.via ?? g.via
  // An anonymous instrument carries no standing to revoke. Its current app
  // mode still decides access; every person/app grant must match authority.
  if (
    policy != null && (g.person != null || g.role != null) &&
    g.policy !== policy
  ) {
    if (!seat || !g.person) return null
    role = await seat(g.person)
  }
  return {
    ...(g.service ? { service: g.service } : {}),
    person: g.person ?? null,
    role,
    ...(g.roles ? { roles: g.roles } : {}),
    ...(g.passes && !role ? { passes: g.passes } : {}),
    via: instrumentEid(
      typeof via == 'string' && via ? via : `visit:${sha256(sealed)}`,
    ),
    ...g.visitor?.arrived ? { arrived: g.visitor.arrived } : {},
  }
}
