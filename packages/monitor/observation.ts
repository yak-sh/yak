import type { Bundle, Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { signed } from '@yaks/graph/provenance'
import { token } from '@yaks/graph/sha256'

export type Finding = {
  key: string
  title: string
  detail: string
  at?: string
}

export type Sample = {
  cursor: string
  facts: Record<string, unknown>
  checks: Finding[]
  events: Finding[]
}

export type Monitor = {
  name: string
  project: string
  runbook: string
}

/** The entity holding the most recent measurements. */
export let monitorEid = (name: string): string => identityEid('monitor', [name])

let findingEid = (monitor: string, key: string) =>
  identityEid('monitor_finding', [monitor, key])

let comp = (row: Bundle | undefined, name: string) =>
  row?.[name] as Comp | undefined

/** What a collector should resume from after its last committed sample. */
export let checkpoint = (row?: Bundle): string =>
  String(comp(row, 'monitor')?.cursor ?? '')

let taskBody = (
  finding: Finding,
  at: string,
  monitor: string,
  runbook: string,
) =>
  [
    finding.detail,
    `Observed at ${at}. For the latest measurements, see #${monitor}.`,
    `Use \`${runbook}\` to investigate. Fix the cause and verify it live before completing this task.`,
  ].join('\n\n')

/** Save a sample, its findings and one knock for repairs opened by this pass. */
export let observe = async (
  graph: Pick<Graph, 'get' | 'apply'>,
  monitor: Monitor,
  sample: Sample,
  at: string,
  previous: Bundle | undefined,
  recipient: () => string | Promise<string>,
): Promise<Bundle[]> => {
  let eid = monitorEid(monitor.name)
  let was = comp(previous, 'monitor')
  let active = new Set(was?.active as string[] | undefined)
  let checks = new Map(sample.checks.map((finding) => [finding.key, finding]))
  let events = new Map(sample.events.map((finding) => [finding.key, finding]))
  let findings = [...events.values(), ...checks.values()]
  let ids = findings.map(({ key }) => findingEid(eid, key))
  let before = ids.length
    ? await graph.get(ids, [
      'task',
      'monitor_finding',
      'completed',
      'cancelled',
    ])
    : []
  let tasks = new Map(before.map((row) => [row.entity.eid, row]))
  let opened: string[] = []
  let patches: Bundle[] = [{
    entity: { eid },
    $was: { monitor: { at: token(was?.at) } },
    doc: { title: `${monitor.name} health` },
    monitor: {
      at,
      cursor: sample.cursor,
      facts: sample.facts,
      active: [...checks.keys()],
    },
  }]

  for (let finding of findings) {
    let id = findingEid(eid, finding.key)
    let task = tasks.get(id)
    let last = comp(task, 'monitor_finding')
    let seen = finding.at ?? at
    let opening = !task?.task || (
      checks.has(finding.key) && !active.has(finding.key) &&
      (task.completed || task.cancelled)
    )
    if (!opening && !checks.has(finding.key)) continue
    patches.push({
      entity: { eid: id },
      monitor_finding: {
        monitor: eid,
        key: finding.key,
        firstSeen: opening ? seen : last?.firstSeen ?? seen,
        lastSeen: seen,
      },
      ...opening
        ? {
          task: {},
          doc: {
            title: `${monitor.name}: ${finding.title}`,
            body: taskBody(finding, seen, eid, monitor.runbook),
          },
          filed: { project: monitor.project, priority: 0 },
          ...task?.completed ? { completed: null } : {},
          ...task?.cancelled ? { cancelled: null } : {},
        }
        : {},
    })
    if (opening) opened.push(`- #${id} ${finding.title}`)
  }

  if (opened.length) {
    patches.push({
      entity: { eid: identityEid('monitor_knock', [eid, at]) },
      knock: { target: await recipient() },
      doc: {
        body:
          `${monitor.name} needs repair. Read these repair tasks with graph_show and take or route the work for live verification.\n\n${
            opened.join('\n')
          }`,
      },
    })
  }

  return await graph.apply(signed(patches, { by: monitor.project }), {
    trusted: true,
  })
}
