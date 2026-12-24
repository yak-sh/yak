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
