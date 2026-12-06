/**
 * Blockers: what a person must do before something in a space works, asked
 * for by whoever needs it. Nothing here is kept as a list. The requests are
 * the rows that already say something is missing:
 *
 * - a connection the space owns that is `needed` (an app asked for a key or a
 *   sign-in with connection_need) or `broken` (the service refused it), and
 *   that an app of the space uses for everyone (not one that asks each person
 *   to connect their own); done once it is connected;
 * - a `need{space, app, of}` in the directory: `of: 'payments'` is an app
 *   asking the space to take payments, done once the space's seller can
 *   (`seller.ready`, or the house account).
 *
 * Whoever asked may leave `directions{body}` on the request: Markdown for
 * the person, for what happens once they leave yaks.app (a provider's own
 * form, a document to send). A blocker is computed from those rows each time
 * (`blockersOf`), so it is gone the moment what fulfils it arrives, and the
 * request is never marked done by hand (M-59035).
 *
 * The directory answers a space's blockers as a read of the person, only to
 * an owner (`blockers`, `blockerRows`), and the page draws them as a small
 * card in the corner (./blockers-view.ts). The card, open, has an address of
 * its own, and so has each item in it (`blockersPath`).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { type Built, line } from '@yaks/query'
import type { VocabDoc } from '@yaks/vocab'
import blockersJson from './vocab/blockers.vocab.json' with { type: 'json' }
import { dashboardPath, integrationLogo, managePath } from './routes.ts'
import type { Host } from './host.ts'

let LINE = '.blocker.space='

/** The blockers of the space `eid`, as a read of the person. */
export let blockers = (eid: string): string => LINE + eid

/** The space a `blockers` line asks about, or undefined for another line. */
export let blockersSpace = (line: string): string | undefined =>
  line.startsWith(LINE) ? line.slice(LINE.length) : undefined

/** The page row's words, for the tab's page graph. */
export let blockerWords: VocabDoc = blockersJson as VocabDoc

/** What a request is of: a connection to an outside service, or a setup the
 * platform does itself. */
export type Of = 'connection' | 'payments'

/** One thing to do: the request it is (`request`, the eid of the connection
 * or the need), what it is of, what to do, the service's logo, the titles of
 * the apps it holds up, how it stands, the page it is done on, and what the
 * asker wrote for the person. */
export type Blocker = {
  request: string
  of: Of
  title: string
  logo?: string
  unblocks: string[]
  state: Standing
  href: string
  directions?: string
}

/** A connection as the space holds it. */
export type Held = {
  eid: string
  integration: string
  status: string
  directions?: string
}

/** An app's link to a connection it calls out through (`uses`), `each` when
 * every person who uses the app connects their own. */
export type Use = { app: string; connection: string; each?: boolean }

/** A `need` row of the space. */
export type Need = {
  eid: string
  of: string
  app?: string
  directions?: string
}

/** Everything a space's blockers are computed from. */
export type Asked = {
  space: { slug: string }
  seller: { ready: boolean; submitted: boolean; house?: boolean } | null
  /** the space's apps, by title (else slug), any in the trash marked */
  apps: { eid: string; title: string; slug?: string; trashed?: unknown }[]
  connections: Held[]
  uses: Use[]
  needs: Need[]
  /** each integration's title and the address of its logo, by name */
  integrations: Map<string, { title: string; logo?: string }>
  /** what the payment provider is called */
  provider: string
}

/** How a blocker stands: a connection with no credential yet, or one the
 * service refused; a setup not begun, begun and left unfinished, or sent
 * and waiting on the provider's review. */
export type Standing =
  | 'needed'
  | 'broken'
  | 'unstarted'
  | 'unfinished'
  | 'reviewing'

let paymentsState = (seller: Asked['seller']): Standing =>
  !seller ? 'unstarted' : seller.submitted ? 'reviewing' : 'unfinished'

/**
 * The space's open requests as blockers, in the order a person does them:
 * payments first, then connections by title. A connection only some apps'
 * people connect for themselves, or that nothing uses, holds nothing up and
 * is left out, as is every request whose app is in the trash.
 *
 * ```ts
 * import { blockersOf } from '@yaks/platform/blockers'
 * import { assertEquals } from '@std/assert'
 * let asked = {
 *   space: { slug: 'grove' },
 *   seller: null,
 *   apps: [{ eid: 'a', title: 'Give' }, { eid: 'b', title: 'Mail' }],
 *   connections: [
 *     { eid: 'c', integration: 'gmail', status: 'needed' },
 *     { eid: 'd', integration: 'voipms', status: 'connected' },
 *   ],
 *   uses: [{ app: 'b', connection: 'c' }, { app: 'b', connection: 'd' }],
 *   needs: [{ eid: 'n', of: 'payments', app: 'a', directions: 'Ask for the discount.' }],
 *   integrations: new Map([['gmail', { title: 'Gmail' }]]),
 *   provider: 'Stripe',
 * }
 * assertEquals(blockersOf(asked).map((b) => [b.title, b.unblocks, b.state, b.href]), [
 *   ['Connect Stripe', ['Give'], 'unstarted', '/manage/grove/selling'],
 *   ['Connect Gmail', ['Mail'], 'needed', '/manage/grove/connections#c'],
 * ])
 * assertEquals(blockersOf({ ...asked, seller: { ready: true, submitted: true } }).length, 1)
 * ```
 */
export let blockersOf = (asked: Asked): Blocker[] => {
  let live = new Map(
    asked.apps.filter((a) => !a.trashed).map((a) => [
      a.eid,
      a.title || a.slug || a.eid,
    ]),
  )
  let slug = asked.space.slug
  let ready = !!asked.seller && (asked.seller.ready || !!asked.seller.house)
  let payments = ready
    ? []
    : asked.needs.filter((n) =>
      n.of == 'payments' && (!n.app || live.has(n.app))
    )
  let paying: Blocker[] = payments.length
    ? [{
      request: payments[0].eid,
      of: 'payments',
      title: `Connect ${asked.provider}`,
      unblocks: unique(
        payments.flatMap((n) => n.app ? [live.get(n.app)!] : []),
      ),
      state: paymentsState(asked.seller),
      href: managePath('selling', slug),
      ...said(payments.map((n) => n.directions)),
    }]
    : []
  let connecting = asked.connections
    .filter((c) => c.status == 'needed' || c.status == 'broken')
    .flatMap((c): Blocker[] => {
      let unblocks = unique(
        asked.uses.filter((u) =>
          u.connection == c.eid && !u.each && live.has(u.app)
        ).map((u) => live.get(u.app)!),
      )
      if (!unblocks.length) return []
      let face = asked.integrations.get(c.integration)
      return [{
        request: c.eid,
        of: 'connection',
        title: `${c.status == 'broken' ? 'Reconnect' : 'Connect'} ${
          face?.title ?? c.integration
        }`,
        ...face?.logo ? { logo: face.logo } : {},
        unblocks,
        state: c.status as Standing,
        href: `${managePath('connections', slug)}#${encodeURIComponent(c.eid)}`,
        ...said([c.directions]),
      }]
    })
    .sort((a, b) => a.title.localeCompare(b.title))
  return [...paying, ...connecting]
}

let unique = (titles: string[]) => [...new Set(titles)].sort()

// Several asks for one setup say each of their directions, once each.
let said = (bodies: (string | undefined)[]) => {
  let all = unique(bodies.filter((b): b is string => !!b?.trim()))
  return all.length ? { directions: all.join('\n\n') } : {}
}

/** A read of the directory: a filter line to the rows it selects. */
export type Read = (q: Built) => Promise<Bundle[]>

/** The space a read of blockers is about, as the directory knows it. */
export type Space = Pick<Asked, 'seller'> & { eid: string; slug: string }

let comp = <T>(b: Bundle, name: string) => (b[name] ?? {}) as Partial<T>

/** The blockers of `space`, whose apps are `apps` (asked beside the rest),
 * read through `read`: its
 * connections, the links from its apps to them, its needs, and the
 * integrations its connections go through, each asked at once and the
 * integrations after, their logos at addresses on `host`. */
export let blockersRead = async (
  read: Read,
  space: Space,
  apps: Asked['apps'] | Promise<Asked['apps']>,
  provider: string,
  host: Host = {},
): Promise<Blocker[]> => {
  let [roster, held, links, asks] = await Promise.all([
    apps,
    read(line`.connection.owner=${space.eid}&?directions`),
    read(line`.edge.from.app.space=${space.eid}&.uses`),
    read(line`.need.space=${space.eid}&?directions`),
  ])
  let connections = held.map((b): Held => ({
    eid: b.entity.eid,
    integration: String(comp<Held>(b, 'connection').integration),
    status: String(comp<Held>(b, 'connection').status),
    ...comp<{ body: string }>(b, 'directions').body
      ? { directions: comp<{ body: string }>(b, 'directions').body }
      : {},
  }))
  let open = connections.filter((c) =>
    c.status == 'needed' || c.status == 'broken'
  )
  let names = [...new Set(open.map((c) => c.integration))]
  let faces = names.length ? await read(line`.integration.name=${names}`) : []
  return blockersOf({
    space,
    seller: space.seller,
    apps: roster,
    connections,
    uses: links.map((b) => {
      let edge = comp<{ from: string; to: string }>(b, 'edge')
      return {
        app: String(edge.from),
        connection: String(edge.to),
        each: !!comp<{ each: boolean }>(b, 'uses').each,
      }
    }),
    needs: asks.map((b) => {
      let need = comp<Need>(b, 'need')
      let body = comp<{ body: string }>(b, 'directions').body
      return {
        eid: b.entity.eid,
        of: String(need.of),
        ...need.app ? { app: String(need.app) } : {},
        ...body ? { directions: body } : {},
      }
    }),
    integrations: new Map(faces.map((b) => {
      let i = comp<
        { name: string; title: string; logo: string; image: string }
      >(b, 'integration')
      let name = String(i.name)
      let logo = integrationLogo({ name, logo: i.logo, image: i.image }, host)
      return [name, { title: i.title || name, ...logo ? { logo } : {} }]
    })),
    provider,
  })
}

// A property the row has no word on is left out, as the graph keeps it.
let drop = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(
    Object.entries(o).filter(([, v]) =>
      v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)
    ),
  ) as T

/** The blockers of `space` as `person`'s rows, each derived from the person
 * and the request, so two people's rows never meet. */
export let blockerRows = (
  person: string,
  space: string,
  all: Blocker[],
): Bundle[] =>
  all.map((b, rank) => ({
    entity: { eid: derivedEid(`blocker|${person}|${b.request}`) },
    blocker: drop({ space, rank, ...b }),
  }))

/** The blockers of `space` that `rows` hold, in their order. */
export let blockersHeld = (rows: Bundle[], space: string): Blocker[] =>
  rows.flatMap((r) => {
    let b = r.blocker as
      | (Blocker & { space?: string; rank: number })
      | undefined
    return b?.space == space ? [b] : []
  })
    .sort((a, b) => a.rank - b.rank)
    .map(({ space: _, rank: __, ...b }) => ({
      ...b,
      unblocks: b.unblocks ?? [],
    }))

/** The query naming the card opened, and the one naming one item in it. */
export let OPEN = 'blockers'
export let ITEM = 'blocker'

/**
 * Where a space's blockers are shown open, on its Dashboard: the list, or
 * one item in it by its request.
 *
 * ```ts
 * import { blockersPath } from '@yaks/platform/blockers'
 * import { assertEquals } from '@std/assert'
 * assertEquals(blockersPath('grove'), '/grove?blockers')
 * assertEquals(blockersPath('grove', 'c1'), '/grove?blocker=c1')
 * assertEquals(blockersPath('yak'), '/manage/yak/dashboard?blockers')
 * ```
 */
export let blockersPath = (space: string, request?: string): string =>
  `${dashboardPath(space)}?${
    request ? `${ITEM}=${encodeURIComponent(request)}` : OPEN
  }`

/** What an address opens of the card: nothing, the list (`true`), or the
 * item it names.
 *
 * ```ts
 * import { opened } from '@yaks/platform/blockers'
 * import { assertEquals } from '@std/assert'
 * assertEquals(opened('/grove'), undefined)
 * assertEquals(opened('/grove?blockers'), true)
 * assertEquals(opened('https://yaks.app/grove/updates?blocker=c1'), 'c1')
 * ```
 */
export let opened = (address: string): true | string | undefined => {
  let { searchParams } = new URL(address, 'https://yaks.app')
  return searchParams.get(ITEM) || (searchParams.has(OPEN) ? true : undefined)
}
