// Read and mark app failures through caller-admitted stores.
import type { Bundle } from '@yaks/graph'
import { type Clock, within } from '@yaks/fp'
import { type Line, line as ql, sub } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import { type Hit, same, storedHit, trackedHit } from './app-hit.ts'
import { byId, closing, past, type Seen } from './unseen.ts'

type App = {
  eid: string
  slug: string
  version?: number | null
  trashed?: unknown
}

export type Door = {
  query: (asked: Line) => Promise<Bundle[]>
  mark: (
    hits: Hit[],
    mark: 'notified' | 'archived',
    fixed?: Set<string>,
  ) => Promise<number>
}

/** How long a listing waits on an app's own store ({@link openIn} `late`).
 * A store nobody has used lately wakes before it answers, which took 4.5 s
 * for each of its two reads (bug c8ff82c4), while the space's tracker, which
 * holds every break since, answers in tens of milliseconds. */
export let STORE_PATIENCE: number = 1_500

/** The open failures an app's own store keeps, unseen only unless `all`.
 * Published ids still name pre-tracker rows there. New reports never write
 * there; this translation preserves old handles. The app's own sessions write
 * their errors there too, as transcript entries. A failed command's answer
 * (@yaks/effects invocation.ts) also carries `exception`, beside its `output`:
 * that is the call's result, and the tracker occurrence its worker break filed
 * is the one report of it. */
export let storedIn = async (
  at: Pick<Door, 'query'>,
  all = false,
): Promise<Hit[]> => {
  let seen = all ? ql`` : ql`&!notified`
  let found = await Promise.all(
    (['exception', 'error'] as const).map(async (facet) =>
      (await at.query(
        ql`.${facet}&!output&?doc&?content&?created&?entry&!archived${
          sub(seen)
        }`,
      )).map((row) => storedHit(facet, row))
    ),
  )
  return found.flat()
}

// Open tracker occurrences, plus the translation for pre-tracker published
// ids. Unseen only unless `all`; all independent doors are read together.
// With `late`, the app's own store is waited on for {@link STORE_PATIENCE}
// only: past that the tracker's occurrences answer alone and `late` is told,
// while the store goes on waking for the next ask. Without it (an archive,
// whose ids may name the store's rows) the store is waited on as long as it
// takes.
export let openIn = async (
  at: Door,
  space: { trashed?: unknown },
  app: App,
  tracked: () => Promise<Bundle[]>,
  all = false,
  clock?: Clock,
  late?: () => void,
): Promise<Hit[]> => {
  // A trashed store is dormant; its errors return with the app on restore.
  if (app.trashed || space.trashed) return []
  let own = storedIn(at, all)
  let kept = late
    ? within(own, STORE_PATIENCE, clock).then((rows) => {
      if (rows) return rows
      late()
      return []
    })
    : own
  try {
    let found = await Promise.all([
      kept,
      tracked().then((rows) => rows.map(trackedHit)),
    ])
    return found.flat()
  } catch (e) {
    throw new Error(`${app.slug}: ${e instanceof Error ? e.message : e}`)
  }
}

export let offered = async <A extends App>(
  { mark }: Door,
  app: A,
  hits: Hit[],
  all: boolean,
): Promise<Seen<A>[]> => {
  let fresh = hits.filter((h) => !('notified' in h))
  if (fresh.length) {
    await mark(fresh, 'notified')
  }
  let said = all ? hits : hits.filter((h) => !past(app, h))
  return said.map((hit) => ({ app, hit }))
}

// Behind us, so it stops showing — whether the caller fixed it or is only
// saying it is stale: `archived`, the mark that stops a report showing here
// and in the unseen section. Nothing matched is worth saying; a stale id is
// how a person learns it is already archived. The count is the reports the
// stores say they archived, never the ones asked of them.
export let archive = async (
  open: Hit[],
  { mark }: Door,
  { seen = [], fixed = [] }: { seen?: string[]; fixed?: string[] },
): Promise<number> => {
  // With nothing open, there is nothing to archive, and the listing says so.
  if (!open.length) return 0
  let words = [...seen, ...fixed]
  let hits = closing(open, words)
  if (!hits.length) {
    throw refuse('missing', `nothing open here by ${words.join(', ')}`)
  }
  // An explicit fix applies to the whole break, even when a seen bound
  // includes some or all of its occurrences. A bound alone proves no fix.
  let fixes = byId(hits, fixed)
  let verified = new Set(
    hits.filter((h) => fixes.has(same(h))).map((h) => h.entity.eid),
  )
  return await mark(hits, 'archived', verified)
}
