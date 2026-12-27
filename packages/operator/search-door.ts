/**
 * The search box's door: the public pages, the gallery's listings and, for
 * someone signed in, what their own pages reach. It reads what draws the
 * destinations, so a result is never a page its reader could not open.
 *
 * @module
 */
import { searchChoices, searchResponse } from '@yaks/dashboard/jump'
import { publicPages } from '@yaks/dashboard/jump-docs'
import type { Destination } from '@yaks/ux/jump'
import { type Desk, updatesAcross } from '@yaks/dashboard/updates-across'
import type { Bundle } from '@yaks/graph'
import { admin } from '@yaks/identity/admission'
import type { Sessions } from '@yaks/identity/session'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Seat } from '@yaks/platform/directory-decisions'
import type { Meta, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { SITE } from '@yaks/site/listed-pages'
import { PATHS } from '@yaks/visits/variant'
import { caught } from '@yaks/workerd/defects'
import { foundOf, operatorSearch } from './operator-search.ts'
import { directoryResults, type PersonReads, picks } from './person-rows.ts'

type Paged = Parameters<typeof publicPages>

/** What the search box reads of its host's settings. */
export type SearchEnv = Host & { CLOCK?: { now: () => number } }

/** What a host lends the search box. */
export type SearchHost<E> =
  & Pick<Sessions<E>, 'sessionAt'>
  & Pick<PersonReads<E>, 'connectionResults'>
  & {
    /** the store a person's choices are kept in */
    meta: (env: E) => Meta
    /** the public pages the host draws */
    rendered: Paged[1]
    /** the guide's pages, and where each is */
    guide: { pages: Paged[2]; pathOf: Paged[3] }
    /** the gallery's listings that match */
    listings: (dir: Directory, env: E, q: string) => Promise<Destination[]>
    /** whether anyone can be paid here */
    selling: (env: E) => Promise<boolean>
    /** whether a space has a support contract */
    supported: (env: E, space: Space, dir: Directory) => Promise<boolean>
    /** a line read from a space's Operator store */
    query: (env: E, space: Space, who: Who, q: string) => Promise<unknown>
    updatesDesk: (env: E, dir: Directory) => Desk<Who>
  }

/** The search box's door over a host. A posted `form` is a choice to keep. */
export let searchDoor = <E extends SearchEnv>(
  host: SearchHost<E>,
): (
  req: Request,
  env: E,
  dir: Directory,
  form?: FormData,
) => Promise<Response> =>
async (req, env, dir, form) => {
  let session = await host.sessionAt(req, env, null, dir)
  let person = session?.person
  let params = new URL(req.url).searchParams
  if (form || params.get('source') == 'choices') {
    return searchChoices(
      host.meta(env),
      person,
      form && {
        href: String(form.get('href') ?? ''),
        q: String(form.get('q') ?? ''),
        at: new Date(env.CLOCK?.now() ?? Date.now()).toISOString(),
      },
    )
  }
  let seat = ({ space, role }: Seat) => ({
    space,
    who: { person: person!, role, until: session!.exp },
  })
  return searchResponse<Seat>(params, {
    pages: () =>
      publicPages(
        [...SITE, ...PATHS],
        host.rendered,
        host.guide.pages,
        host.guide.pathOf,
      ),
    listings: (q) => host.listings(dir, env, q),
    report: caught,
    reader: person
      ? {
        seats: () => dir.seated(person),
        picks,
        admin: () => admin({ dir, person }),
        shops: () => host.selling(env),
        directory: (seats) => directoryResults(env, dir, person, seats),
        support: (space) => host.supported(env, space, dir),
        connections: (s) => host.connectionResults(env, dir, person, s),
        operator: async (s, q) =>
          foundOf(
            await host.query(
              env,
              s.space,
              seat(s).who,
              operatorSearch({ space: s.space.eid, q }),
            ) as Bundle[],
          ),
        updates: (seats, q) =>
          updatesAcross(host.updatesDesk(env, dir), seats.map(seat), {
            filter: { q },
          }),
      }
      : undefined,
  })
}
