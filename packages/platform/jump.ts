/** Destinations visible to one browser. The host supplies the ordinary
 * page reads, bound to that browser's session. @module */
import type { Destination } from '@yaks/ux/jump'
import { writes } from '@yaks/member/words'
import { managePath, viewTitles } from './routes.ts'
import type { Role, Space } from './directory-types.ts'
import { pageDestinations } from './jump-pages.ts'
import { updateResults } from './jump-updates.ts'
import type { Placed } from './updates-view.ts'
import type { Picked } from './side-rows.ts'

type Seat = { space: Space; role: Role }
type Reader<S extends Seat> = {
  seats: () => Promise<S[]>
  picks: (seats: S[]) => Picked[]
  admin: () => Promise<boolean>
  shops: () => Promise<boolean>
  directory: (seats: S[]) => Promise<Destination[]>
  support: (space: Space) => Promise<boolean>
  connections: (seat: S) => Promise<Destination[]>
  operator: (seat: S, q: string) => Promise<Destination[]>
  updates: (seats: S[], q: string) => Promise<{
    updates: Placed[]
    missed: { space: Space; error?: unknown }[]
  }>
}

export let searchResponse = async <S extends Seat>(
  params: URLSearchParams,
  host: {
    pages: () => Destination[]
    listings: (q: string) => Promise<Destination[]>
    reader?: Reader<S>
    report: (error: unknown, tags: { request: string; space?: string }) => void
  },
): Promise<Response> => {
  let { reader } = host
  let source = params.get('source')
  let q = params.get('q')?.trim()
  let partial = false
  let failed = (error: unknown, request: string, space?: string) => {
    partial = true
    host.report(error, { request, space })
    return []
  }
  let read = async (): Promise<Destination[]> => {
    if (source == 'listings' && q) return host.listings(q)
    if (source == 'pages') {
      let pages = host.pages()
      if (!reader) return pages
      let [seats, admin, shops] = await Promise.all([
        reader.seats(),
        reader.admin(),
        reader.shops(),
      ])
      return [
        ...pageDestinations({
          signedIn: true,
          spaces: reader.picks(seats),
          admin,
          shops,
        }),
        ...pages,
      ]
    }
    if (!reader) return []
    let seats = (await reader.seats()).filter(({ space }) => !space.trashed)
    if (source == 'directory') {
      // Members can open Billing to contact a space's support provider.
      let extra = seats.filter((s) => s.role != 'owner').map(async (
        { space },
      ) =>
        await reader.support(space)
          ? [{
            title: 'Contact support',
            group: `Page · ${space.title || space.slug}`,
            subtitle: viewTitles.billing,
            href: managePath('billing', space.slug),
            keywords: 'billing',
          }]
          : []
      )
      return (await Promise.all([reader.directory(seats), ...extra])).flat()
    }
    if (source == 'connections') {
      return (await Promise.all(
        seats.filter((s) => s.role == 'owner').map((s) =>
          reader.connections(s).catch((e) =>
            failed(e, 'Search connections', s.space.slug)
          )
        ),
      )).flat()
    }
    if (source != 'work' || !q) return []
    let answers = await Promise.all([
      ...seats.map((seat) =>
        reader.operator(seat, q)
          .catch((e) => failed(e, 'Search Operator', seat.space.slug))
      ),
      reader.updates(seats.filter(({ role }) => writes(role)), q)
        .then(({ updates, missed }) => {
          for (let { space, error } of missed) {
            failed(error, 'Search updates', space.slug)
          }
          return updateResults(q, updates)
        }).catch((e) => failed(e, 'Search updates')),
    ])
    return answers.flat()
  }
  let rows = await read()
  return Response.json(rows, {
    headers: {
      'cache-control': 'private, no-store',
      ...partial ? { 'x-yak-partial': '1' } : {},
    },
  })
}
