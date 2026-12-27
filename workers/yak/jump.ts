// Compose search with the same reads used to draw the destinations.
import { searchChoices, searchResponse } from '@yaks/dashboard/jump'
import { publicPages } from '@yaks/dashboard/jump-docs'
import { foundOf, operatorSearch } from '@yaks/operator/operator-search'
import type { Bundle } from '@yaks/graph'
import { caught } from '@yaks/workerd/defects'
import { type Directory, type Seat } from './directory.ts'
import type { Env } from './env.ts'
import { sessionAt } from './session.ts'
import { meta } from './speaks.ts'
import { directoryResults, picks } from '@yaks/operator/person-rows'
import { connectionResults } from './side.ts'
import { updatesDesk } from './updates.ts'
import { updatesAcross } from '@yaks/dashboard/updates-across'
import { storeQuery } from './build-door.ts'
import { admin } from './tool.ts'
import { supportFor } from './support-contracts.ts'
import { shops } from './payments.ts'
import { PAGES } from '../../plugins/yaks-app/guide.ts'
import { pathOf } from '../../plugins/yaks-app/docs.ts'
import { PATHS } from '@yaks/visits/variant'
import { RENDERED } from './seo.ts'
import { SITE } from '@yaks/site/listed-pages'
import { listedPages } from '@yaks/gallery/publisher-page'

export let search = async (
  req: Request,
  env: Env,
  dir: Directory,
  form?: FormData,
) => {
  let session = await sessionAt(req, env, null, dir)
  let person = session?.person
  let params = new URL(req.url).searchParams
  if (form || params.get('source') == 'choices') {
    return searchChoices(
      meta(env),
      person,
      form
        ? {
          href: String(form.get('href') ?? ''),
          q: String(form.get('q') ?? ''),
          at: new Date(env.CLOCK?.now() ?? Date.now()).toISOString(),
        }
        : undefined,
    )
  }
  let seat = ({ space, role }: Seat) => ({
    space,
    who: { person: person!, role, until: session!.exp },
  })
  return searchResponse<Seat>(params, {
    pages: () => publicPages([...SITE, ...PATHS], RENDERED, PAGES, pathOf),
    listings: (q) => listedPages(dir, env, q),
    report: caught,
    reader: person
      ? {
        seats: () => dir.seated(person),
        picks,
        admin: () => admin({ dir, person }),
        shops: async () => (await shops(env)).on(),
        directory: (seats) => directoryResults(env, dir, person, seats),
        support: async (space) => !!await supportFor(env, space, dir),
        connections: (s) => connectionResults(env, dir, person, s),
        operator: async (s, q) =>
          foundOf(
            await storeQuery(
              env,
              s.space,
              seat(s).who,
              operatorSearch({ space: s.space.eid, q }),
            ) as Bundle[],
          ),
        updates: (seats, q) =>
          updatesAcross(updatesDesk(env, dir), seats.map(seat), {
            filter: { q },
          }),
      }
      : undefined,
  })
}
