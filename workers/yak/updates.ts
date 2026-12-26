// A person's Updates (@yaks/operator/updates-desk), over this Worker's
// directory, stores, proposals and previews.
import { updatesDesks } from '@yaks/operator/updates-desk'
import { storeApply, storeQuery } from './build-door.ts'
import { directory, directoryOf, fetch } from './directory.ts'
import { bound, type Env } from './env.ts'
import { friendHost } from './friends.ts'
import { inApp } from './tool.ts'

let ctxOf = (env: Env, person: string) => ({
  env,
  dir: directoryOf(env.STORE),
  person,
})

export let { updatesDesk, shownAnswer } = updatesDesks<Env>({
  directory: (env) => directory(bound(env.DIRECTORY, fetch, env)),
  query: (...asked) => storeQuery(...asked),
  apply: (...written) => storeApply(...written),
  friends: (env) => friendHost(env),
  proposing: async (env, person, dir = directoryOf(env.STORE, env)) =>
    (await import('./connector-tools.ts')).proposalHost({ env, dir, person }),
  appIn: (env, person, space, app) =>
    inApp(ctxOf(env, person), { space: space.slug, app }),
  linkTo: async (env, person, ...draft) =>
    (await (await import('./preview.ts')).linkOf(ctxOf(env, person), ...draft))
      .at,
})
