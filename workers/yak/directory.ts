// Binds the platform directory to the Worker namespace and app declarations.
export * from '@yaks/directory/directory'
export { over, type Part, part, seeding } from '@yaks/directory/directory-door'
import { gitLoan, type GitStorage } from '@yaks/directory/directory-git'
import { type Actor, type Bundle } from '@yaks/graph'
import type { Door, Namespace } from '@yaks/durable-object/door'
import { jittered } from '@yaks/durable-object/resets'
import { appCodes, appStanding } from '@yaks/member/app-authority'
import { builtIn } from '@yaks/member'
import { appCopyOf, copyOf } from '@yaks/directory/directory-copy'
import { type App, type Role, type Space } from '@yaks/platform/directory-types'
import {
  appRoleReviewers,
  type Directory,
  directory,
  releaseOf,
  served,
  storeAt,
} from '@yaks/directory/directory'
import { DIRECTORY, PLATFORM_STORE, storeName } from '@yaks/platform/names'
import type { Host as HostEnv } from '@yaks/platform/host'
import {
  fetch as door,
  stamp as write,
  stampInPages as writePages,
} from '@yaks/directory/directory-door'
import type { Env } from './env.ts'
import type { DeclarationStorage } from './declaration.ts'
import { directoryStore, meta, storeOf } from './speaks.ts'
import { lentStore } from '@yaks/platform/hosted-children'

/** What Git storage needs of this Worker's env, its STORE still the binding. */
type GitEnv = Omit<GitStorage, 'STORE'> & { STORE?: Namespace }

export let fetch = (
  req: Request,
  env: Pick<Env, 'STORE' | 'META' | 'CLOCK'>,
  scope: 'shared' | 'invocation' = 'shared',
): Promise<Response> =>
  door(req, meta(env), () => env.META?.door ?? directoryStore(env), scope)

export let stamp = (
  env: { STORE: Namespace },
  mutation: { entities: Bundle[] },
  opts?: { stamp?: boolean; actor?: Actor },
): Promise<Bundle[]> => write(meta(env), mutation, opts)

export let stamping = (env: { STORE: Namespace }) =>
(
  mutation: { entities: Bundle[] },
  opts?: { stamp?: boolean; actor?: Actor },
): Promise<Bundle[]> => stamp(env, mutation, opts)

export let stampInPages = (
  env: { STORE: Namespace },
  entities: Bundle[],
  opts?: { stamp?: boolean; actor?: Actor },
): Promise<void> => writePages(meta(env), entities, opts)

export let appStore = (
  ns: Namespace,
  space: Space,
  app: App,
  env?:
    & HostEnv
    & Partial<DeclarationStorage>
    & Pick<Env, 'KEPT_ANSWERS' | 'SERVING_COPY'>,
): Door => {
  let at = storeAt(space, app, env)
  let blobs = env?.BLOBS
  let directoryCopy = env && copyOf(env)
  let serving = directoryCopy?.current
    ? appCopyOf(env?.SERVING_COPY, at.name)
    : undefined
  let vocab = blobs && (async () => {
    let [{ declarationOf }, { appVocab }] = await Promise.all([
      import('./declaration.ts'),
      import('./vocab.ts'),
    ])
    return appVocab(
      (await declarationOf({ ...env, BLOBS: blobs }, space, app)).vocab,
    )
  })
  return storeOf(
    ns,
    // The directory is an app of the platform's own space too.
    at.name == PLATFORM_STORE ? DIRECTORY : at.name,
    at.app,
    jittered(env?.CLOCK),
    vocab,
    env?.CLOCK,
    env?.KEPT_ANSWERS,
    serving?.read && (async ({ key, person, role }) => {
      let answer = await serving.read!(key)
      if (!answer) return null
      let fresh = directory({
        fetch: (req) =>
          fetch(req, { STORE: ns, CLOCK: env?.CLOCK }, 'invocation'),
      }, { copy: directoryCopy, time: env?.CLOCK })
      let page = await fresh.page(space.slug, app.slug, person)
      if (
        !page.space || page.space.trashed || !page.app || page.app.trashed ||
        page.app.eid != app.eid ||
        page.app.access != app.access ||
        releaseOf(page.app) != at.app.release ||
        storeName(page.space, page.app) != at.name
      ) return null
      let standing = appStanding(page.role, page.grants?.get(app.eid))
      if (standing.roles || standing.role != role) return null
      let [current, allowed] = await Promise.all([
        serving.current!(answer.revision),
        page.app.policy != null && directoryCopy!.current!(page.app.policy),
      ])
      if (!current || !allowed) return null
      return new Response(answer.body, {
        headers: {
          'content-type': 'application/json',
          'cache-control': 'private, no-store',
        },
      })
    }),
  )
}

/** Read an app's role definitions through the kernel's trusted query. */
export let appRoleRows = (
  env: Env,
  space: Space,
  app: App,
): Promise<Bundle[]> =>
  appStore(env.STORE, space, app, env).consume(
    `/query?trusted=1&q=${encodeURIComponent('(.app_role|.app_ability)&?doc')}`,
    async (res) => {
      if (!res.ok) {
        throw new Error(
          `Role definitions for ${space.slug}/${app.slug}: ${res.status}`,
        )
      }
      return await res.json()
    },
    undefined,
    { 'x-yak-kernel': '1' },
  )

/** The request's standing on one app, resolving its custom grants in the app. */
export let appRoleStanding = async (
  env: Env,
  space: Space,
  app: App,
  seat: Role | null | undefined,
  names: string[] | undefined,
) =>
  appStanding(
    seat,
    names,
    seat != 'owner' && names?.some((name) => !builtIn(name))
      ? await appRoleRows(env, space, app)
      : undefined,
  )

/** Resolve a person's current standing when no routing snapshot is held. */
export let appRoleFor = async (
  env: Env,
  dir: Pick<Directory, 'role' | 'appGrants'>,
  space: Space,
  app: App,
  person: string,
) => {
  let seat = await dir.role(space, person)
  if (seat == 'owner') return appStanding(seat, null)
  let grants = await dir.appGrants(app, person)
  return appRoleStanding(env, space, app, seat, grants.map((g) => g.access))
}

/** The reviewer a proposal can still reach. An empty setting opens it to owners. */
export let appRoleReviewer = async (
  env: Env,
  space: Space,
  app: App,
  role: string,
): Promise<string | null> => {
  let dir = directoryAt(env)
  let reviewer = (await appRoleReviewers(dir, [app.eid])).get(app.eid)?.get(
    role,
  )
  if (!reviewer || reviewer == 'operator') return reviewer ?? null
  let [present, standing] = await Promise.all([
    dir.hasPerson(reviewer),
    appRoleFor(env, dir, space, app, reviewer),
  ])
  return present && appCodes(standing) ? reviewer : null
}

/** Prepare a declaration without selecting it for ordinary Store requests.
 * The directory's pointer moves only when record() commits. */
export let draftStore = (
  ns: Namespace,
  space: Space,
  app: App,
  release: string,
  env: HostEnv = {},
): Door =>
  storeOf(ns, storeName(space, app), {
    ...served(space, app, env),
    release,
    base: releaseOf(app),
  })

/** The directory a signed-in page reads, with its fenced serving copy available
 * if the primary stalls, and an app's files through `git` when given. */
export let directoryAt = (
  env: Pick<Env, 'DIRECTORY' | 'STORE' | 'META' | 'SERVING_COPY' | 'CLOCK'>,
  git?: GitEnv,
): Directory =>
  directory(env.DIRECTORY ?? { fetch: (req) => fetch(req, env) }, {
    ...git ? { git: gitLoan(lentStore(git)) } : {},
    copy: copyOf(env),
    time: env.CLOCK,
  })

// The directory as a Store object reads it: the same client the kernel's own
// callers hold, over the meta store directly, since a Durable Object is handed
// the namespace and no service binding. Memoized per namespace so the meta
// space is seeded once per isolate rather than once per ask, and read fresh:
// what a store asks — what a space has spent this month (meter.ts
// `accounted`), whether its app is in the trash (graph.ts `tick`) — must not be
// a moment old.
let reached = new WeakMap<Namespace, Directory>()
export let directoryOf = (ns: Namespace, git?: GitEnv): Directory => {
  if (git) {
    return directory({ fetch: (req) => fetch(req, { STORE: ns }) }, {
      git: gitLoan(lentStore(git)),
    })
  }
  let held = reached.get(ns)
  if (!held) {
    reached.set(
      ns,
      held = directory({ fetch: (req) => fetch(req, { STORE: ns }) }),
    )
  }
  return held
}
