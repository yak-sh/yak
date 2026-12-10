// An app made ready before a person opens it: its store woken and its worker
// started, from the moment its link or icon is drawn, so the page they open
// next doesn't wait out the app's cold start. What the app serves is
// unchanged: its worker is started through the platform's wrapper, which
// answers the start itself (dispatch.ts `WARMING`), so none of the app's code
// is asked anything and its pages are gated as they always are.
import type { App, Space } from '@yaks/platform/directory-types'
import { scriptOf, storeName } from './directory.ts'
import type { Env } from './env.ts'
import { nowhere, script, scriptName, WARMING } from './dispatch.ts'
import { ahead } from '@yaks/platform/door'
import { wake } from './used.ts'
import { refusals } from '@yaks/durable-object/resets'
import { STUCK } from './wake.ts'
import { spaceHost } from '@yaks/platform/host'

// An app started in the last minute is still up: a page drawn again, or a
// side drawn on every page, starts it once a minute, not once a view.
let WARM = 60_000
let MOST = 1024
let warm = new Map<string, number>()

// The namespace can refuse a start in its own opaque words for a minute on
// end: a lookup of a script never uploaded hung 5 s and failed so, twice a
// minute apart, between lookups that answered `Worker not found` (bug
// e1871a99). The next draw starts the app again, so a start is reported once
// refused for as long as a wake is (wake.ts `STUCK`).
let refused = refusals(STUCK, {
  what: (key) => `app start ${key}`,
  act: 'its start',
  next: 'the next draw',
})

// The apps any one page starts, its first: a side lists a person's apps in
// the order they reach for them.
let EACH = 8

/** Start `app`'s worker and wake its store, unless this isolate did in the
 * last minute. */
export let warmApp = (
  env: Env,
  space: Space,
  app: App,
  now = Date.now(),
): void => {
  let name = scriptName(scriptOf(space, app))
  let key = `${app.eid} ${name}`
  if (now - (warm.get(key) ?? -Infinity) < WARM) return
  warm.delete(key)
  warm.set(key, now)
  if (warm.size > MOST) warm.delete(warm.keys().next().value!)
  wake(env, storeName(space, app))
  let { DISPATCH } = env
  if (!DISPATCH || app.worker === '') return
  ahead(
    async () => {
      try {
        let started = await script(DISPATCH, name, app, {
          person: null,
          role: null,
        }).fetch(
          new Request(`https://${spaceHost(env, space.slug)}/${app.slug}/`, {
            method: 'HEAD',
            headers: { [WARMING]: '1' },
          }),
        )
        refused.answered(key)
        return started
      } catch (error) {
        if (nowhere(error)) {
          refused.answered(key)
          return new Response(null)
        }
        if (warm.get(key) == now) warm.delete(key)
        let failure = refused.refused(key, error, now)
        if (failure == null) return new Response(null)
        throw failure
      }
    },
    { request: 'app warm', app: app.eid },
  )
}

/** Which links on a roster get a speculative start. Fill spare places with
 * apps whose store can start even though they have no worker. */
export let warmable = (apps: App[]): App[] =>
  [
    ...apps.filter((app) => app.worker !== ''),
    ...apps.filter((app) => app.worker === ''),
  ].slice(0, EACH)

/** Start the apps drawn in the roster, with the explicitly chosen one first. */
export let warmApps = (
  env: Env,
  space: Space,
  apps: App[],
  chosen?: string | null,
): void => {
  let picked = chosen && apps.find((app) => app.slug == chosen)
  if (picked) warmApp(env, space, picked)
  for (let app of warmable(apps)) if (app != picked) warmApp(env, space, app)
}
