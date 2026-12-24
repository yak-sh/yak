// The tracker owns each bug's marks. Heal shares work only when the app
// report explicitly names its platform mirror, not on a title or fault match.
import type { Bundle, Comp } from '@yaks/graph'
import type { WorkGroup } from './follow.ts'
import { rate } from './pressure.ts'

export type Report = { bug: Bundle; url: string; scope?: string }

let comp = (row: Bundle) => row.bug as Comp
let open = (row: Bundle) => !row.archived && !row.resolved
let key = ({ bug, url, scope }: Report) =>
  url == 'yaks.app' && scope && comp(bug).app && comp(bug).mirror
    ? String(comp(bug).mirror)
    : bug.entity.eid

export let incidents = (
  reports: Report[],
  now: number,
): Map<string, WorkGroup> => {
  let related = new Map<string, Report[]>()
  for (let report of reports) {
    if (!report.bug.bug || report.url != 'yaks.app') continue
    let id = key(report)
    let group = related.get(id) ?? []
    group.push(report)
    related.set(id, group)
  }
  let groups = new Map<string, WorkGroup>()
  for (let [id, group] of related) {
    let peers = [...new Set([id, ...group.map(({ bug }) => bug.entity.eid)])]
    if (peers.length < 2) continue
    let active = group.filter(({ bug }) => open(bug))
    let lead = (active.find(({ scope }) => !scope) ?? active[0] ??
      group.find(({ bug }) => bug.resolved) ?? group[0])?.bug.entity.eid
    let pace = Math.max(0, ...active.map(({ bug }) => rate(bug, now)))
    let waiting = active.some(({ bug }) => Number(comp(bug).waited ?? 0) > 0)
    for (let { bug } of group) {
      let eid = bug.entity.eid
      groups.set(eid, {
        id,
        peers,
        lead: eid == lead,
        open: !open(bug) && (active.length > 0 || eid != lead),
        pace,
        waiting,
      })
    }
  }
  return groups
}

/** How far apart two bugs with one fault may begin and still be taken for one
 * cause. */
export let TOGETHER = 10 * 60_000

/** For each open bug, the others that broke with the same fault within
 * {@link TOGETHER} of it, in any tracker. They keep tasks of their own: a
 * shared fault is a guess at a shared cause, never proof. */
export let twins = (reports: Report[]): Map<string, string[]> => {
  let first = (row: Bundle) => Date.parse(String(comp(row).first ?? ''))
  let faults = new Map<string, Bundle[]>()
  for (let { bug } of reports) {
    if (!bug.bug || !open(bug) || !comp(bug).fault) continue
    let fault = String(comp(bug).fault)
    faults.set(fault, [...faults.get(fault) ?? [], bug])
  }
  let found = new Map<string, string[]>()
  for (let bugs of faults.values()) {
    for (let bug of bugs) {
      let alike = bugs.filter((other) =>
        other.entity.eid != bug.entity.eid &&
        Math.abs(first(other) - first(bug)) <= TOGETHER
      )
      if (alike.length) {
        found.set(bug.entity.eid, alike.map((other) => other.entity.eid))
      }
    }
  }
  return found
}
