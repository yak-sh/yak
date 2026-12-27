/**
 * A person's Updates from every space, at `/updates`.
 *
 * @module
 */
import { updateFilter } from '@yaks/dashboard/update-rows'
import { writes } from '@yaks/member'
import type { Directory } from '@yaks/platform/directory-client'
import { url as hostUrl } from '@yaks/platform/host'
import { MANAGE, talkPath } from '@yaks/platform/routes'
import { moved } from '@yaks/serving/answers'
import { redirect } from '@yaks/serving/api-answers'
import { nothingHere } from '@yaks/site/status-pages'
import { lookingAhead } from '@yaks/ui/ahead'
import type { Clock } from '@yaks/workerd/timing'
import { loading, unread } from './manage-answers.ts'
import type { ManageEnv, ManageHost } from './manage-host.ts'
import type { ManageReads, Owner } from './manage-reads.ts'
import { appsFor, sideApps } from './person-rows.ts'

/** Draws every space's Updates for a person. */
export type EveryUpdate<E> = (
  req: Request,
  env: E,
  dir: Directory,
  person: string,
  until: number | undefined,
  asked: string | null,
  c: Clock,
) => Promise<Response>

/** Every space's Updates, over what a host lends. */
export let everyUpdates = <E extends ManageEnv>(
  host: ManageHost<E>,
  { beside }: ManageReads<E>,
): EveryUpdate<E> => {
  // The person's Updates from every space's Operator they talk with, at
  // `/updates` (@yaks/operator/updates-pages `allUpdatesPage`), beside the side of
  // the space they came from (`?in=`), else their own. An address from before the space was in
  // the path (`?space=`) still goes to that space's Updates.
  let everyUpdate = async (
    req: Request,
    env: E,
    dir: Directory,
    person: string,
    until: number | undefined,
    asked: string | null,
    c: Clock,
  ): Promise<Response> => {
    let url = new URL(req.url)
    // A tab drawn before the reach watch still asks here without opening Updates.
    if (url.searchParams.has('waiting')) {
      return new Response(null, { status: 410 })
    }
    if (asked) {
      let to = new URL(talkPath('updates', asked), hostUrl(env))
      for (let [k, v] of url.searchParams) {
        if (k != 'space') to.searchParams.append(k, v)
      }
      return moved(req, to.href)
    }
    if (req.method != 'GET' && req.method != 'HEAD') return nothingHere(env)
    let seats = (await c.time('directory_read', () => dir.seated(person)))
      .filter(
        (s) => !s.space.trashed && writes(s.role),
      ).sort((a, b) => Number(b.own) - Number(a.own))
    let held = seats.map(({ space, role }) => ({
      space,
      who: { person, role, until } satisfies Owner,
    }))
    let into = url.searchParams.get('in')
    let home = held.find((s) => s.space.slug == into) ?? held[0]
    if (!home) return redirect(hostUrl(env, MANAGE), 303)
    let shelves = new Map(held.map(({ space, who }) => [
      space.slug,
      appsFor(dir, space, who),
    ]))
    let roster = shelves.get(home.space.slug)!
    let apps = Promise.all(
      [...shelves].map(async ([slug, read]) =>
        [slug, sideApps(await read)] as const
      ),
    ).then((all) => new Map(all))
    apps.catch(() => {})
    let filter = updateFilter(url.searchParams)
    let { allUpdatesPage } = await c.time(
      'page_modules',
      host.pages,
    )
    let answer = await unread(
      req,
      allUpdatesPage(
        env,
        home,
        held,
        c.time(
          'sidebar',
          () =>
            beside(
              env,
              dir,
              home.space,
              home.who,
              roster.then(sideApps),
              false,
              !filter.archived && loading(req),
            ),
        ),
        apps,
        !lookingAhead(req),
        c,
        dir,
        filter,
      ),
      filter,
    )
    if (answer.ok && !filter.archived) {
      host.warmApps(env, home.space, await roster)
    }
    return answer
  }

  return everyUpdate
}
