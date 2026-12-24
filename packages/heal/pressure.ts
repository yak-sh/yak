// Triage from the tracker summary, without reading occurrences on each pass.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { human, short } from '@yaks/id'
import { operatorOf } from '@yaks/session'

/** Average hits per minute while the bug is still reporting. A one-minute
 * denominator keeps a few reports at the same instant from paging anyone. */
export let rate = (row: Bundle, now: number): number => {
  let bug = row.bug as Comp
  let first = Date.parse(String(bug?.first ?? ''))
  let last = Date.parse(String(bug?.last ?? ''))
  if (!(last >= first && now - last < 5 * 60_000)) return 0
  return Math.max(0, Number(bug.hits ?? 0) - 1) /
    Math.max(1, (last - first) / 60_000)
}

export let urgent = (rate: number): boolean => rate >= 10
export let priority = (rate: number): number =>
  urgent(rate) ? 0 : rate >= 5 ? 0.5 : 1

/** The store's own failures aren't suitable for a small-model trial. The
 * fault wording also covers builds where a source location isn't available. */
export let storeFailure = (row: Bundle): boolean => {
  let { spot, fault } = row.bug as Comp
  let { title } = (row.doc ?? {}) as Comp
  return /(?:^|\/)packages\/(?:sqlite|store)\//i.test(String(spot ?? '')) ||
    /\b(?:store (?:guarded )?write failed|a versioned write outside a unit of the store|a write went async inside a transaction)\b/i
      .test(`${fault ?? ''}\n${title ?? ''}`)
}

/** One notice per opening, even after a restart or a second tracker replay.
 * If no operator can hear now, leave it for the project's next operator. */
export let incidentKnock = async (
  g: Graph,
  bug: Bundle,
  task: Bundle,
  home: string | undefined,
  pace: number,
  read: string,
): Promise<Bundle[]> => {
  let filed = (task.filed as Comp | undefined)?.project
  let project = home || String(filed ?? '')
  if (!project || !g.vocab.comp('knock')) return []
  let opening = (bug.regressed as Comp | undefined)?.at
  let eid = identityEid('heal_incident', [
    bug.entity.eid,
    String(opening ?? ''),
  ])
  // The document is the receipt, independent of delivery marks or routing.
  if ((await g.get([eid], ['doc'])).some((row) => row.doc)) return []
  let target = await operatorOf(g, project) ?? project
  return [{
    entity: { eid },
    $was: { doc: { title: null } },
    knock: { target, about: task.entity.eid },
    ...(g.vocab.comp('routine') ? { routine: null } : {}),
    doc: {
      title: '',
      body:
        `Unattended bug ${short(bug.entity.eid)}: ${
          Math.round(pace)
        } hits/min.\n\n` +
        `Work: ${human(g.vocab)(task)}. Read the bug with \`${read}\`.`,
    },
  }]
}
