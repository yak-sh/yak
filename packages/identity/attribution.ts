// A browser's guest work, and the durable handover when it signs in. The
// directory keeps one browser and a worked edge to each app it reached. The
// edge remains unfinished until that store has filled every matching byline.
import { type Line, line } from '@yaks/query'
import { link } from '@yaks/edge'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { guarded } from '@yaks/graph/guard'
import { token } from '@yaks/graph/sha256'
import { instrumentEid } from '@yaks/platform/instrument'
import { type Id, idOf } from '@yaks/platform/listing'
import type { Ledger } from '@yaks/platform/directory-types'
import { json, readBody } from '@yaks/api'

export type Browser = { via: string; source?: string }
type Owner = { person: string | null; browsers?: string[] }

/** Current directory claims, read afresh for this caller. A grant carries
 * identity, while the directory keeps which earlier guest work it owns. */
export let browsersOf = async <W extends Owner>(
  store: Ledger,
  who: W,
): Promise<W> =>
  who.person
    ? {
      ...who,
      browsers:
        (await store.query(line`.browser.by=${who.person}`, { live: true }))
          .map((row) => instrumentEid(row.entity.eid)),
    }
    : who

/** Register a committed guest write. A durable app effect owes this receipt,
 * so signing in and a reset may happen before the directory learns about it.
 * Every registration owes a run (facets/attribution-effects.ts), so the
 * receipt is touched even where it already stands pending. */
export let contributed = async (
  store: Ledger,
  via: string,
  app: string,
): Promise<void> => {
  via = instrumentEid(via)
  await store.apply([
    { entity: { eid: via }, browser: {} },
    { ...link(via, 'worked', app), completed: null, $touch: true },
  ])
}

/** Every identity a browser's guest work may stand under: its instrument, and
 * the older name its cookie may still carry. */
export let viasOf = ({ via, source }: Browser): string[] => [
  ...new Set([instrumentEid(via), via, ...source ? [source] : []]),
]

/** What a claim reads: the browser's rows and its unfinished receipts. */
export let claimLine = (vias: string[]): Line =>
  line`.entity.eid=${vias} .browser|.worked .edge.from=${vias} !completed`

/** The writes that make a browser `by`'s, given what {@link claimLine} found,
 * or none where it is somebody's already. The browser is claimed even where
 * the directory has not heard of it: its first guest write may be registered
 * only after the sign-in, and is filled because the claim stands by then. */
export let claiming = (
  vias: string[],
  found: Bundle[],
  by: string,
): Bundle[] => {
  let rows = found.filter((row) => row.browser)
  let holder = (row: Bundle) => {
    let held = (row.browser as { by?: Id | null }).by
    return held ? idOf(held) : null
  }
  if (rows.some((row) => holder(row) && holder(row) != by)) return []
  let unheld = new Set([
    ...rows.filter((row) => !holder(row)).map((row) => row.entity.eid),
    ...rows.some((row) => row.entity.eid == vias[0]) ? [] : [vias[0]],
  ])
  if (!unheld.size) return []
  return [
    ...[...unheld].map((via) => ({
      entity: { eid: via },
      browser: { by },
      $was: { browser: { by: null } },
    })),
    // Touched, since the receipt holds nothing new: the write is what owes
    // the run (@yaks/graph unchanged.ts).
    ...found.filter((row) => row.worked).map((r) => ({
      entity: r.entity,
      worked: {},
      $touch: true,
    })),
  ]
}

/** The verified cookie alone can claim guest work. Touching its receipts in
 * this same transaction owes durable runs, which survive a restart. A sign-in
 * that starts a session claims in its own write (graph.ts `arrival`). */
export let claimed = async (g: Ledger, browser: Browser | null, by: string) => {
  if (!browser) return
  let vias = viasOf(browser)
  let writes = claiming(vias, await g.query(claimLine(vias)), by)
  if (!writes.length) return
  try {
    await g.apply(writes)
  } catch (error) {
    // Two sign-ins may race; the first verified claimant keeps the byline.
    if (!(error instanceof Stale)) throw error
  }
}

/** One bounded store pass. Attribution changes preserve when and how each
 * stamp was written; matching one stamp never assigns the other one's author.
 *
 * Every guest write owes a run, so passes for one browser overlap and may
 * select the same rows. A pass whose rows moved before it wrote selects
 * again: what another pass filled no longer matches, and each such loss means
 * another write landed. */
export let attributed = async (
  graph: Graph,
  via: string,
  by: string,
  size = 30,
): Promise<{ filled: number; more: boolean }> => {
  let vias = [...new Set([via, instrumentEid(via)])]
  while (true) {
    let rows = await graph.read(
      line`(.created.via=${vias} !created.by|.updated.via=${vias} !updated.by) .limit=${size} ?created ?updated`,
    ) as Bundle[]
    let bundles = rows.map((r) => {
      let out: Bundle = { entity: r.entity, $was: {} }
      for (let name of ['created', 'updated']) {
        let stamp = r[name] as Comp | undefined
        if (
          typeof stamp?.via == 'string' && vias.includes(stamp.via) && !stamp.by
        ) {
          out[name] = { by }
          out.$was![name] = { by: null, via: token(stamp.via) }
        }
      }
      return out
    })
    if (
      !bundles.length ||
      await guarded(graph, bundles, { trusted: true, stamp: false })
    ) return { filled: bundles.length, more: bundles.length == size }
  }
}

export { attributionDoc, registrationDoc } from './vocab.ts'

/** The door the attribution of a session's rows is asked at, `{via, by}`. The
 * host lets in only the kernel. */
export let attributeDoor = async (
  request: Request,
  graph: () => Parameters<typeof attributed>[0],
): Promise<Response> => {
  if (request.method != 'POST') {
    return json({ error: 'NotFound', message: 'no route' }, 404)
  }
  let { via, by } = JSON.parse(await readBody(request)) as {
    via?: unknown
    by?: unknown
  }
  if (typeof via != 'string' || typeof by != 'string' || !via || !by) {
    return json({
      error: 'Refused',
      message: 'attribution needs via and by',
    }, 400)
  }
  return Response.json(await attributed(graph(), via, by))
}
