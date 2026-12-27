/**
 * A space's Selling page: its fundraisers, and the app its first gift is taken in.
 *
 * @module
 */
import { markup } from '@yaks/html'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { SLUG } from '@yaks/platform/names'
import { donationPath } from '@yaks/platform/routes'
import { fundsLater } from '@yaks/selling/payment-view'
import { shelf } from '@yaks/serving/app-serving'
import { nothingHere } from '@yaks/site/status-pages'
import { CallError } from '@yaks/tools/errors'
import type { ManageEnv, ManageHost, SpaceDesk } from './manage-host.ts'
import type { Owner } from './manage-reads.ts'

/** Answers a space's Selling page and its forms. */
export type Selling<E> = (
  req: Request,
  env: E,
  dir: Directory,
  space: Space,
  who: Owner,
  url: URL,
) => Promise<Response>

/** The Selling page, over what a host lends. */
export let sellingPages = <E extends ManageEnv>(
  host: ManageHost<E>,
  desk: SpaceDesk<E>,
): Selling<E> => {
  let createGivingApp = async (
    env: E,
    dir: Directory,
    space: Space,
    person: string,
    slugs: string[],
  ) => {
    let slug = 'give'
    for (let n = 2; slugs.includes(slug); n++) slug = `give-${n}`
    let make = host.pageTool(env, dir, person)
    try {
      await make('app_new', {
        space: space.slug,
        slug,
        title: 'Giving',
        access: 'public',
        blank: true,
      })
    } catch (error) {
      if (!(error instanceof CallError)) throw error
      let made = await dir.app(space, slug)
      return made?.slug == slug && !made.trashed && made.access == 'public'
        ? made
        : { refused: error.message }
    }
    let app = await dir.app(space, slug)
    if (!app) throw new Error('Giving app creation returned no app')
    return app
  }

  return async (req, env, dir, space, who, url) => {
    let { person } = who
    let reading = req.method == 'GET' || req.method == 'HEAD'
    let donations = url.searchParams.get('donations')
    if (donations != null && !SLUG.test(donations)) return nothingHere(env)
    let here = (await dir.apps(space)).filter((app) => app.space == space.eid)
    let apps = shelf(here, who).all
    let legacy = donations == null
      ? undefined
      : apps.find((app) =>
        app.slug == donations || app.slugs.includes(donations)
      )?.slug
    if (donations != null && !legacy) return nothingHere(env)
    // The page answers before its funds are read, since that asks every
    // app's own store; its browser reads them from `?funds`
    // (@yaks/selling/payment-view `fundsLater`).
    if (reading && !url.searchParams.has('funds')) {
      let from = new URL(url)
      from.searchParams.set('funds', '1')
      return desk(req, env, dir, space, who, 'selling', {
        donation: [fundsLater(from.pathname + from.search)],
      })
    }
    let action = new URL(donationPath(space.slug), url)
    return host.fundSettings(
      {
        req,
        env,
        space,
        apps,
        legacy,
        back: legacy
          ? new URL(donationPath(space.slug, legacy), url)
          : undefined,
        who,
        create: () =>
          createGivingApp(
            env,
            dir,
            space,
            person,
            here.flatMap((app) => [app.slug, ...app.slugs]),
          ),
      },
      action,
      (status, donation) =>
        reading
          ? new Response(markup(donation), {
            status,
            headers: {
              'content-type': 'text/html; charset=utf-8',
              'cache-control': 'private, no-store',
            },
          })
          : desk(req, env, dir, space, who, 'selling', { status, donation }),
    )
  }
}
