// An app's deploy history, clonable: `git clone https://<space>.yaks.app/
// <app>/` — the address straight from the browser — or the same at
// `<app>.git`. The door is @yaks/git's (`door`: which address is which, the
// redirect from the browser's, the challenge and the refusals); this file is
// the platform's half of it — which app a name is, who is asking, and where its
// refs and its objects are.
//
// It is a hostname's door (@yaks/platform/routes `Door`), because a repository is not a page of
// the app: `<app>.git` is a sibling address of `<app>/`, and
// @yaks/platform/routes admits no dot in a slug, so nothing an app can be
// called reaches here. Answering ahead of the apps is what keeps the home
// app's worker — which answers every address no app claims — from being
// handed a clone it cannot parse.
//
// A repository includes the app's private files and every past release, so
// cloning requires a seat that writes in the space, regardless of the app's
// access. A grant (`yak auth yaks.app --key` takes one) is the password git is asked for.
// A trashed app is not found by anyone, credential
// or not, because it is not there to be refused. This is the one
// door that tells a proven caller an app exists — the pages answer 404 — and
// it is the price of a clone being able to end.
//
// The two halves live apart, and that is the whole shape of it: `ref` is the
// directory's row, on the app, because access is decided there; the objects
// are one global graph in a store of their own, because an object is named by
// the digest of its own bytes and the same file deployed twice is one row
// (@yaks/git/app-source). So this reads a branch from the directory and hands @yaks/git a
// reader over the other store.
import { DRAFT, MAIN, objects, RECEIVE } from '@yaks/git'
import { door, type Found } from '@yaks/git/door'
import { writes } from '@yaks/member'
import { appCodes, appStanding } from '@yaks/member/app-authority'
import { background, bound as bindReport, caught } from '@yaks/workerd/defects'
import type { Directory } from '@yaks/directory/directory'
import type { Space } from '@yaks/platform/directory-types'
import type { Host as Site } from '@yaks/platform/host'
import type { Role } from '@yaks/platform/directory-types'
import type { Clock as Time } from '@yaks/fp'
import type { Meta } from '@yaks/store/meta'
import type { Pushing } from './git-push.ts'
import { draftRef } from './draft-ref.ts'
import { held } from '@yaks/directory/directory-git'
import {
  type GitLoan,
  objectsOf,
  refAt,
  spacePacks,
} from '@yaks/git/app-source'
import { held as heldGrant, ledger, narrowed } from '@yaks/identity/grants'
import type { Arrived } from '@yaks/platform/routes'
import { nobody, type Who } from '@yaks/platform/caller'
import { type Clock, clock, timed } from '@yaks/workerd/timing'
import { left, timeouts, waiting } from '@yaks/workerd/waits'

/** The bindings the door reads for itself. */
export type GitEnv = Site & {
  SESSION_SECRET?: string
  OAUTH_KV?: unknown
  CLOCK?: Time
}

/** What a host lends the door. */
export type GitHost<E extends GitEnv> = {
  /** what git prints above its password prompt */
  realm: string
  /** a fresh view of the platform directory */
  directory: (env: E) => Directory
  rows: (env: E) => Meta
  /** where trees and commits are read, none on a host keeping no Git */
  git: (env: E) => GitLoan | undefined
  /** who a request with no password is from */
  whoIs: (
    req: Request,
    env: E,
    roleOf: (person: string) => Promise<Role | null>,
    space: string,
  ) => Promise<Who>
  /** what a push by this person is lent, loaded when one arrives */
  pushing: (
    env: E,
    by: { dir: Directory; person: string; clock: Clock },
  ) => Promise<Pushing>
}

// Who is cloning, and what they hold in this space. The password is a `yaks_`
// grant: the one credential the platform puts in a person's own hands, minted
// by the `grant` tool, sealed under the session secret and revocable by its ledger
// row (@yaks/identity/grants). It is read here at its source rather than
// through the identity door, which resolves the same token but carries the OAuth
// provider — `cloudflare:` modules only workerd can load — in with it. No new kind of token: a connector's OAuth bearer is simply not a
// clone credential, since nothing ever shows it to the person who would type it
// into a URL.
//
// With no Basic at all the request is asked as it arrived, which is how a
// browser's cookie still counts. A grant narrowed to one space reaches no
// other, which is what `narrowed` says at every door that takes one.
let cloner = async <E extends GitEnv>(
  host: GitHost<E>,
  env: E,
  req: Request,
  said: string | null,
  dir: Directory,
  space: Space,
): Promise<Who> => {
  if (!said) {
    return await host.whoIs(
      req,
      env,
      (p) => dir.role(space, p),
      space.eid,
    )
  }
  let grant = env.SESSION_SECRET
    ? await heldGrant(said, env.SESSION_SECRET, ledger(env.OAUTH_KV, dir))
    : null
  if (!grant) return nobody
  let reach = grant.space ? narrowed(dir, grant.space, grant.spaceEid) : dir
  return { person: grant.person, role: await reach.role(space, grant.person) }
}

// The app a name is in this space, as the request may see it: none where the
// space or the app is not there, or the platform keeps no objects to serve.
let find = <E extends GitEnv>(
  host: GitHost<E>,
  env: E,
  at: string,
  c: Clock,
) =>
async (
  slug: string,
  req: Request,
  said: string | null,
): Promise<Found | null> => {
  let git = host.git(env)
  if (!git) return null
  let dir = host.directory(env)
  let rows = host.rows(env)
  // A clone made before the space or the app moved keeps its remote, so an
  // old address is served where it lands (directory.ts `answering`,
  // D-131924); a fetch from it is the same repository, named by eid.
  let space = await c.time('space', () => dir.answering(at))
  if (!space) return null
  let app = slug ? await dir.answeringApp(space, slug) : null
  if (slug && (!app || app.trashed)) return null
  let repository = app?.eid ?? space.eid
  let who = await c.time('who', () => cloner(host, env, req, said, dir, space))
  let code = writes(who.role) && await (async () => {
    if (who.role == 'owner' || !who.person) return who.role == 'owner'
    if (app) {
      let grants = await dir.appGrants(app, who.person)
      return appCodes(appStanding(who.role, grants.map((g) => g.access)))
    }
    // The space repository contains the source of each of its apps.
    let grants = await dir.spaceAppGrants(space, who.person)
    return [...grants.values()].every((names) =>
      appCodes(appStanding(who.role, names))
    )
  })()
  let pushing = new URL(req.url).pathname.endsWith('/' + RECEIVE) ||
    new URL(req.url).searchParams.get('service') == RECEIVE
  let writesHere = code && !space.trashed
  let head: Promise<string | null> | undefined
  let current = () => head ??= refAt(held(rows), repository)
  let stored = objectsOf(git)
  let from = objects(stored.objects, stored.bytes)
  let draft = app && who.person
    ? async () => (await draftRef(dir, held(rows), app)).tip
    : null
  return {
    reads: pushing ? writesHere : code,
    proven: !!who.person,
    refs: {
      list: async () => {
        let [commit, pending] = await c.time(
          'refs',
          () => Promise.all([current(), draft?.()]),
        )
        return [
          ...commit ? [{ name: MAIN, oid: commit }] : [],
          ...pending ? [{ name: DRAFT, oid: pending }] : [],
        ]
      },
    },
    ...pushing && writesHere && who.person
      ? {
        receive: {
          branch: app ? DRAFT : MAIN,
          base: app ? MAIN : undefined,
          time: (stage, work) => c.time(stage, work),
          streamAfter: () => {
            let remaining = left()
            if (remaining != null) {
              return { ms: Math.max(0, remaining - 2_000), clock: env.CLOCK }
            }
          },
          accept: (push) => {
            let work = c.time('accept', () =>
              waiting('git accept', async () => {
                let [{ received }, pushed] = await Promise.all([
                  import('./git-push.ts'),
                  host.pushing(env, { dir, person: who.person!, clock: c }),
                ])
                await received(pushed, space, app, push)
              }))
            background(work.then(() => {}, () => {}))
            return work
          },
        },
      }
      : {},
    objects: app || pushing
      ? from
      : spacePacks(git, held(rows, true), space, from).objects(
        bindReport((error) =>
          caught(error, { request: 'stored Git pack', space: at })
        ),
      ),
  }
}

/** The door on a space's hostname: a `Response` for a repository's address,
 * `null` for anything else, which the apps then answer. The realm
 * names the platform a person would think they are signing in to rather than
 * the space's hostname. */
// A push answers with where its time went (@yaks/workerd/timing): `accept` is the
// release it made, and the rest of `total` is reading and unpacking the pack.
export let gitDoor = <E extends GitEnv>(
  host: GitHost<E>,
): (at: Arrived<E>) => Promise<Response | null> =>
async (at) => {
  if (at.space == null) return null
  let c = clock()
  let receiving = at.req.method == 'POST' && at.path.endsWith('/' + RECEIVE)
  if (receiving) timeouts(c.header)
  let serve = door({
    realm: host.realm,
    find: find(host, at.env, at.space, c),
    failed: bindReport((error) =>
      caught(error, { request: 'git upload-pack', space: at.space })
    ),
    hold: (work) =>
      background(
        work.catch((error) =>
          caught(error, { request: 'git push warm', space: at.space })
        ),
      ),
  })
  let res = await c.counting(async () => {
    try {
      return await serve(at.req)
    } catch (error) {
      if (receiving) {
        caught(error, {
          request: 'git receive-pack',
          space: at.space,
          server_timing: c.header(),
        })
      }
      throw error
    }
  })
  return res && at.req.method == 'POST' ? timed(res, c) : res
}
