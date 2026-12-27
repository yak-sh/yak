/**
 * The directory's watch of the lines it answers as reads of the signed-in
 * person (./person-lines.ts): which commits ask each again, and the reader
 * that answers a set of them from one snapshot. The host lends what draws the
 * rows, what it keeps through its sleep, and its revisions.
 *
 * @module
 */
import { computed, type Reached } from '@yaks/api/reached'
import { type Recall, recallFrom, type Shelf } from '@yaks/api/recall'
import { movedSpace } from '@yaks/connections/connections-page'
import { GRANTS } from '@yaks/dashboard/agents'
import { spaceLine } from '@yaks/dashboard/space-pages'
import { UPDATE_WAITING } from '@yaks/dashboard/update-waiting'
import type { Desk } from '@yaks/dashboard/updates-across'
import { after, type Clock, together } from '@yaks/fp'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Row } from '@yaks/platform/directory-row'
import type { Line } from '@yaks/query'
import { type Directory, directoryRows } from './directory.ts'
import { personChanges, presenceWatches } from './person-lines.ts'

type Rows = (
  dir: Directory,
  person: string,
  line: string,
  recall: Recall,
) => Promise<Bundle[]>

/** What a host lends the watch over its directory graph. */
export type PersonWatchHost = {
  /** the revision the directory holds committed, stamped on each row */
  committed: () => number
  /** what moves with every write of the graph's data */
  revision: () => unknown
  whereabouts: Parameters<typeof directoryRows>[0]['whereabouts']
  /** where what a line reads outside the graph is kept */
  shelf: Shelf
  /** a space's Settings, Domains and Trash lines */
  spaceRows: Rows
  /** every other line, but the Updates waiting */
  personRows: Rows
  /** the Updates a person's spaces hold */
  desk: (dir: Directory) => Promise<Desk>
  clock: Clock
  yielded: () => Promise<void>
  hold: (work: Promise<void>) => void
}

// The eid a reference property names (a read hands one back bare or as
// `{eid, name}`).
let refOf = (v: unknown): string | null =>
  typeof v == 'string' ? v : (v as { eid?: string } | null)?.eid ?? null

// Which lines a commit asks again.
let affected = (g: Graph) => (bundles: Bundle[]) => {
  let changes = personChanges(bundles)
  let held = (eids: string[], comp: string) =>
    eids.length ? g.get(eids, [comp]) : []
  return after(
    together([
      held(changes.scopedApps, 'app'),
      held(changes.credentials, 'connection'),
      presenceWatches(g.read, changes.presence),
    ]),
    ([apps, credentials, friends]) => {
      let spaces = new Set(apps.map((b) => refOf((b.app as Comp)?.space)))
      let owners = new Set(
        credentials.map((b) => refOf((b.connection as Comp)?.owner))
          .filter((owner) => owner != null),
      )
      return (line: string, read?: { person?: string | null }) =>
        changes.affects(line, spaces, { owners, person: read?.person }) ||
        friends(line, read)
    },
  )
}

// The directory for one set of lines. Several tabs and views can ask for the
// same seats during a refresh: they share a snapshot, read again if a write
// lands while the views are being composed.
let snapshot = (g: Graph, host: PersonWatchHost): Directory => {
  let rowsFor = async (q: Line) => {
    let at = host.committed()
    let rows = await g.read(q) as Row[]
    return rows.map((row) => ({ ...row, policy: { revision: at } }))
  }
  let version: unknown
  let answers = new Map<Line, ReturnType<typeof rowsFor>>()
  return directoryRows({
    query: (q) => {
      let current = host.revision()
      if (version !== current) {
        version = current
        answers.clear()
      }
      let answer = answers.get(q) ?? rowsFor(q)
      answers.set(q, answer)
      return answer
    },
    apply: async (rows) => await g.apply(rows, { trusted: true }),
    whereabouts: host.whereabouts,
  })
}

/** The watch of a person's lines over the directory's graph `g`. */
export let personWatch = (g: Graph, host: PersonWatchHost): Reached =>
  computed(g, {
    yieldRecovery: host.yielded,
    // Lines a door reads something else again on: commits asked about together
    // may leave one as it was last said, after the door read what they made
    // between.
    signals: (line) => movedSpace(line) != undefined || line == GRANTS,
    affects: affected(g),
    clock: host.clock,
    hold: host.hold,
    readBatch: () => {
      let dir = snapshot(g, host)
      return async (line, read, _writer, load) => {
        let person = read?.person
        if (!person) return []
        if (line == UPDATE_WAITING) {
          let { waitingSeats } = await import('@yaks/dashboard/updates-across')
          let seats = await waitingSeats(await host.desk(dir), person)
          return seats.map(({ bundle }) => bundle)
        }
        let rows = spaceLine(line) ? host.spaceRows : host.personRows
        return await rows(dir, person, line, recallFrom(host.shelf, load))
      }
    },
    tags: { request: 'directory read of a person' },
  })
