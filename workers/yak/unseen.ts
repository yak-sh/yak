// What broke in a space's apps (@yaks/tracker/app-breaks), over this Worker's
// directory, stores and sessions.
import type { Bundle } from '@yaks/graph'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { appBreaks } from '@yaks/tracker/app-breaks'
import { vouched, type Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import { KERNEL as STAMPING } from '@yaks/platform/names'
import { taking } from '@yaks/mail/platform-news'
import { caught } from '@yaks/workerd/defects'
import { tracked } from './app-errors.ts'
import { ceilingLine } from '@yaks/billing/ceiling-line'
import { appStore, directory, directoryOf, fetch, stamp } from './directory.ts'
import { bound, type Env } from './env.ts'
import { lentStore } from './machine.ts'
import { sessionAt } from './session.ts'
import { meta } from './speaks.ts'
import { scheduleMark } from '@yaks/directory/used'

export let {
  serving,
  platformFault,
  noted,
  repairs,
  openIn,
  trackedIn,
  countedIn,
  foresee,
  serve,
  archive,
} = appBreaks<Env, Space, App, Who>({
  meta: metaOf,
  vouched,
  kernel: STAMPING,
  tracker: tracked,
  caught,
  directory: (env) => directory(bound(env.DIRECTORY, fetch, env)),
  store: (env, space, app) => appStore(env.STORE, space, app, env),
  stamp: (env, body) => stamp(env, body),
  viewer: async (env, space, request) =>
    (await sessionAt(request, env, space.eid))?.person,
  errored: (env, app) => scheduleMark(lentStore(env), app.eid, 'errored'),
  send: async (env, space, person, { say, request, options }) => {
    let { storeSend } = await import('./build-door.ts')
    return await storeSend(env, space, { person, role: 'owner' }, {
      id: options.id,
      say,
      request,
    })
  },
})

/** What yaks.app changed that bears on the space's apps, said once. */
export let news = taking<Env>((env, body) => stamp(env, body))

/** Where a space stands against its ceilings, said once beside a reply. */
export let ceiling = ceilingLine<Env>({
  directory: (env) => directory(bound(env.DIRECTORY, fetch, env)),
  budgets: (env) => directoryOf(env.STORE),
  stamp: (env, body) => stamp(env, body),
})

export type Breaks = (bundles: Bundle[]) => Promise<unknown>

/** Workers Builds keeps its retry receipt in the directory's store. Ordinary
 * platform and app failures enter the tracker rather than this receipt log. */
export let metaBreaks = (env: Env): Breaks => (bundles) =>
  meta(env).apply(bundles, KERNEL)
