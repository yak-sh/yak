/** Destinations visible to one browser. The host supplies the ordinary
 * page reads, bound to that browser's session. @module */
import { named } from '@yaks/fts/term'
import { Stale } from '@yaks/graph/errors'
import { eidOf } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import type { Choice, Destination } from '@yaks/ux/jump'
import { writes } from '@yaks/platform/access'
import directoryJson from '@yaks/platform/vocab/directory.vocab.json' with {
  type: 'json',
}
import type { VocabDoc } from '@yaks/vocab'
import type { Meta } from '@yaks/platform/directory-types'
import { KERNEL } from '@yaks/platform/names'
import { managePath } from '@yaks/platform/routes'
import type { Role, Space } from '@yaks/platform/directory-types'
import { pageDestinations } from './jump-pages.ts'
import { updateResults } from './jump-updates.ts'
import type { Placed } from './updates-view.ts'
import type { Update } from './offer-rows.ts'
import type { Picked } from './side-rows.ts'

let choicesOf = eidOf(directoryJson as VocabDoc, 'search_choices')

/** The signed-in person's selections. These score current links and never
 * supply a destination. Keep only the latest choices, across all devices. */
export let searchChoices = async (
  store: Meta,
  person?: string,
  pick?: Choice,
): Promise<Response> => {
  let empty = () => new Response(null, { status: 204 })
  let list = (rows: Choice[]) =>
    Response.json(rows, { headers: { 'cache-control': 'private, no-store' } })
  if (!person) return pick ? empty() : list([])
  if (pick && (!pick.href || pick.href.length > 2048)) return empty()
  let eid = choicesOf(person)
  for (;;) {
    let [row] = await store.query(
      line`.entity.eid=${eid}&?search_choices`,
      { live: true },
    )
    let had = (row?.search_choices as { recent: Choice[] } | undefined)?.recent
    if (!pick) return list(had ?? [])
    let q = named(pick.q).toLowerCase().replace(/\s+/g, ' ').slice(0, 120)
    let recent = [{ ...pick, q }, ...had ?? []].slice(0, 128)
    try {
      await store.apply([{
        entity: { eid },
        search_choices: { person, recent },
        $was: { search_choices: { recent: token(had) } },
      }], KERNEL)
      return empty()
    } catch (error) {
      // Simultaneous choices on two devices both count.
      if (!(error instanceof Stale)) throw error
    }
  }
}

/** Active Operators can still send the previous kind and space label
 * during a rollout. Preserve a matched excerpt when separating them. */
export let operatorResults = (
  space: Pick<Space, 'slug' | 'title'>,
  rows: Destination[],
): Destination[] => {
  let suffix = ' · ' + space.slug
  return rows.map((row) =>
    row.group.endsWith(suffix)
      ? {
        ...row,
        group: row.group.slice(0, -suffix.length),
        subtitle: row.subtitle ?? (space.title || space.slug),
        fullText: true,
      }
      : row
  )
}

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
    updates: Placed<Update>[]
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
            group: 'Page',
            family: 'support',
            space: { slug: space.slug, title: space.title || space.slug },
            subtitle: space.title || space.slug,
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
          .then((rows) => operatorResults(seat.space, rows))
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
