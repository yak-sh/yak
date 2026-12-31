// Who is calling one store and what they may do there: the level a request was
// vouched at, under the roles the store's own rows define, and a person's
// standing in its app as the directory seats them.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Actor, Bundle, Comp, Graph, ReadOpts } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import {
  builtIn,
  type Level,
  PASS,
  passesWrite,
  passOpen,
  policy,
  reads,
  roleLevel,
  roleRows,
} from '@yaks/member'
import {
  appStanding,
  callerRead,
  type Vouch,
  vouchOf,
} from '@yaks/member/app-authority'
import type { Directory } from '@yaks/platform/directory-client'
import { spoken } from './lenses.ts'

/** What a store lends the standing of its callers. */
export type CallerStandingHost = {
  /** the store's graph, once it is open */
  graph: () => Graph | undefined
  /** a branch's graph, where it is open */
  fork: (branch: number) => Graph | undefined
  /** the app the store holds */
  app: () => string | null
  now: () => number
  directory: () => Directory
  /** whether a person is the platform's admin */
  admin: (dir: Directory, person: string) => Promise<boolean>
  /** what the kernel vouched for an actor */
  authority: (actor: Actor | undefined) => Vouch | undefined
  /** whom an actor's command runs as, given the person vouched for */
  runsAs: (
    app: string,
    actor: Actor | undefined,
    vouched: string | null | undefined,
  ) => string | null
}

/** Who an actor is in a store's app, and their level there. */
export type AppCaller = {
  held: NonNullable<Awaited<ReturnType<Directory['appAt']>>>
  person: string | null
  level: Level | null
}

/** The callers of one store. */
export type CallerStanding = {
  /** runs work whose roles are those a branch defines */
  onBranch: <T>(branch: number, work: () => T) => T
  /** the highest level among the roles named */
  level: (names: string[]) => Level | null
  /** whether any of these passes works now, the standing a browser that holds
   * nothing else keeps (@yaks/member/passes) */
  passesOpen: (eids: string[]) => boolean
  /** whether any of these passes lets its holder change rows now */
  passesWrite: (eids: string[]) => boolean
  /** a person's standing in an app, where `enough` says what the act takes */
  standing: (
    dir: Directory,
    space: Parameters<Directory['role']>[0],
    app: Parameters<Directory['appGrants']>[0],
    person: string | null,
    enough: (role: Level | null) => boolean,
  ) => Promise<ReturnType<typeof appStanding>>
  /** whom the kernel vouched for on a request */
  vouchOf: (request: Request) => Vouch
  /** what a request's caller may read */
  read: (request: Request) => ReadOpts
  /** who an actor is in the app this store holds */
  inApp: (app: string, actor: Actor | undefined) => Promise<AppCaller>
  /** A read's options with the standing of the person it is read as, where
   * they name a person and no standing of theirs: none where that person may
   * not read the app this store holds. Any other options are answered as
   * given. */
  sight: (opts: ReadOpts) => Promise<ReadOpts | undefined>
}

/** The standing of one store's callers, made with it. */
export let callerStanding = (host: CallerStandingHost): CallerStanding => {
  // The branch a request is on, whose own role definitions say what a role
  // there may do.
  let branched = new AsyncLocalStorage<number>()

  let definitions = (names: string[]): Bundle[] => {
    let branch = branched.getStore()
    let g = (branch == null ? undefined : host.fork(branch)) ?? host.graph()
    let rows = names.some((name) => !builtIn(name)) && g
      ? roleRows(g.storage)
      : []
    return Array.isArray(rows) ? rows : []
  }
  let level = (names: string[]) => roleLevel(names, definitions(names))
  let vouched = (request: Request): Vouch => {
    let v = vouchOf(request)
    return v.roles ? { ...v, level: level(v.roles) } : v
  }

  let passRows = (eids: string[]): Bundle[] => {
    let rows = host.graph()?.storage.get(eids, [PASS]) ?? []
    return Array.isArray(rows) ? rows : []
  }

  let self: CallerStanding = {
    onBranch: (branch, work) => branched.run(branch, work),
    level,
    passesOpen: (eids) =>
      passRows(eids).some((row) =>
        passOpen(row[PASS] as Comp | undefined, host.now())
      ),
    passesWrite: (eids) => passesWrite(passRows(eids), host.now()),
    // Where the seat and grants fall short of `enough`, the platform's admin
    // stands as an owner, as at every tool door (@yaks/identity/admission
    // `admin`), so what it set going keeps running in a space where it holds no
    // seat. Only then is the directory asked who the admin is.
    standing: async (dir, space, app, person, enough) => {
      if (!person) return appStanding(null, null)
      let seat = await dir.role(space, person)
      if (seat == 'owner') return appStanding(seat, null)
      let names = (await dir.appGrants(app, person)).map((g) => g.access)
      let standing = appStanding(seat, names, definitions(names))
      if (enough(standing.role)) return standing
      return await host.admin(dir, person)
        ? appStanding('owner', null)
        : standing
    },
    vouchOf: vouched,
    // Only the kernel's own grant (`env.APP`) names this store's app as the
    // person (@yaks/member `callerRead`).
    read: (request) => ({
      ...spoken(request),
      ...callerRead(vouched(request), {
        administrative: request.headers.get('x-yak-administrative') == '1',
        app: host.app(),
      }),
    }),
    inApp: async (app, actor) => {
      let dir = host.directory()
      let held = await dir.appAt(app)
      if (!held || held.app.trashed || held.space.trashed) {
        throw new Refused('The app is unavailable.')
      }
      let authority = host.authority(actor)
      let person = host.runsAs(app, actor, authority?.person)
      let level = person == app
        ? 'editor' as const
        : person && !authority?.visit
        ? await dir.role(held.space, person) ??
          (await dir.grant(held.app, person))?.access ?? null
        : null
      return { held, person, level }
    },
    sight: async (opts) => {
      let { person, level, roles, passes, administrative } = opts
      let app = host.app(), g = host.graph()
      if (
        !person || administrative || level != null || roles ||
        passes?.length || !app || !g
      ) return opts
      let dir = host.directory()
      let held = await dir.appAt(app)
      if (!held) return undefined
      let mode = await policy(g.storage).modeOf(app)
      let { role, roles: named } = await self.standing(
        dir,
        held.space,
        held.app,
        person,
        (role) => reads(mode, role),
      )
      return reads(mode, role)
        ? { ...opts, level: role, ...named && { roles: named } }
        : undefined
    },
  }
  return self
}

/** A worker's read under options (@yaks/effects `/effects/scoped`) as `serve`
 * answers it, judged by `sight` first: a worker names only whom it reads as,
 * so the store says what that person holds, and answers no rows where they
 * may not read its app. */
export let sighted = <G>(
  serve: (request: Request, graph: G) => Promise<Response>,
  sight: CallerStanding['sight'],
) =>
async (request: Request, graph: G): Promise<Response> => {
  let asked = await request.json() as { opts?: ReadOpts }
  let opts = await sight(asked.opts ?? {})
  if (!opts) return Response.json([])
  return await serve(
    new Request(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify({ ...asked, opts }),
    }),
    graph,
  )
}
