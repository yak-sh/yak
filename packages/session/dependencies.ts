// Find work a resting transcript can do instead of waiting for an unattended
// dependency. Decisions, proposals nobody accepted, explicit outside blockers and a person's queue remain
// external waits; an agent's queue is work the transcript can take.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { human } from '@yaks/id'
import { line } from '@yaks/query'
import { isProposal, settled, statusOf } from '@yaks/task'
import { awaitedBy } from './awaits.ts'
import { currentStatus } from './react.ts'
import { underway } from './task-session.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** Why a dependency cannot be worked, and the task it holds up. */
export type Problem = { task: Bundle; text: string }

/** A step its run left open or blocked: `text` says how it stands, for anyone,
 * and `decide` goes on from it with what its holder can do. */
export type Left = Problem & { decide: string }

export type Work = {
  tasks: Bundle[]
  claims: Bundle[]
  /** ready steps nobody holds, each to be given a session of its own */
  start: Bundle[]
  /** steps a run was started for and left open: the holder's to decide */
  ended: Left[]
  problems: Problem[]
  resume: Map<Eid, Bundle[]>
  release: Bundle[]
}

let external = async (g: Graph, row: Bundle) => {
  if (row.decision || row.blocked || isProposal(row)) return true
  let assignee = comp(row, 'filed')?.assignee
  return !!assignee && !!g.vocab.comp('person') &&
    !!(await g.get([String(assignee)], ['person']))[0]?.person
}

/** Follow unfinished dependencies to their runnable leaves. Other active
 * workers keep their work; missing or terminal holders can be replaced. */
export let unattended = async (
  g: Graph,
  session: Eid,
  roots: Bundle[],
  starts = false,
): Promise<Work> => {
  let found: Work = {
    tasks: [],
    claims: [],
    start: [],
    ended: [],
    problems: [],
    resume: new Map(),
    release: [],
  }
  let seen = new Set<Eid>()
  let id = human(g.vocab)
  // `path` leads from a task the transcript holds to the one waiting on `eid`.
  let visit = async (eid: Eid, path: Bundle[]): Promise<void> => {
    let task = path.at(-1)!
    let again = path.find((b) => b.entity.eid == eid)
    if (again) {
      found.problems.push({
        task,
        text: `Dependency cycle: ${[...path, again].map(id).join(' -> ')}`,
      })
      return
    }
    if (seen.has(eid)) return
    seen.add(eid)
    let [row] = await g.get([eid])
    if (!row?.task) {
      found.problems.push({
        task,
        text: `Dependency ${
          id(row ?? { entity: { eid } })
        } is missing or is not a task`,
      })
      return
    }
    if (settled(statusOf(g.vocab, row))) return
    if (await external(g, row)) {
      // A step its own run blocked and left is the holder's to watch: nothing
      // else clears the blocker when what it waits on comes through.
      let on = comp(row, 'blocked')?.on
      if (!starts || !on || comp(row, 'claim')?.session) return
      if (!g.vocab.prop('session', 'task') || await underway(g, eid)) return
      let ran = await g.read(line`.session.task=${eid}&.fields=entity.eid`)
      if (!ran.length) return
      found.ended.push({
        task: row,
        text: `${id(row)} is still open, and ${
          ran.map(id).join(', ')
        } left it blocked on: ${on}`,
        decide: '\nIt is yours to decide: clear its blocker once what it ' +
          'waits on is done, so it starts again, or ask',
      })
      return
    }
    let holder = comp(row, 'claim')?.session
    let [owner] = holder && holder != session
      ? await g.get([String(holder)], ['session', 'process', 'exit', 'stop'])
      : []
    // Wrapping a managed run marks the session ended before its process exits.
    // Its process remains the authority, including while it is winding down.
    if (owner?.session && owner.process && !owner.exit) return
    let ended = !owner?.process && comp(owner, 'session')?.ended === true ||
      !!owner?.stop
    let status = owner?.session && !owner.process
      ? await currentStatus(g, String(holder))
      : undefined
    let abandoned = !owner?.session || ended ||
      status == 'failed' || status == 'stopped' ||
      !!owner?.exit && comp(owner, 'exit')?.code !== 0
    if (holder && holder != session && abandoned) {
      // Claim release owns this transition. Never overwrite another holder,
      // including one whose terminal entry has not been reconciled yet.
      found.release.push(row)
      return
    }
    if (holder && holder != session && !abandoned) {
      // A running/queued worker owns its whole dependency chain. A resting
      // worker's leaves are inspected too, so nested parking cannot hide work.
      if (owner?.process ? !owner.exit : status != 'settled') return
    }
    let kids = await awaitedBy(g, eid)
    let open = []
    for (let kid of kids) {
      let [child] = await g.get([kid])
      if (!child || !settled(statusOf(g.vocab, child))) open.push(kid)
    }
    if (open.length) {
      for (let kid of open) await visit(kid, [...path, row])
      return
    }
    if (holder && holder != session && !abandoned) {
      let tasks = found.resume.get(String(holder)) ?? []
      tasks.push(row)
      found.resume.set(String(holder), tasks)
      return
    }
    if (!holder) {
      // A run started for it and still at work has it, claim or no claim.
      if (await underway(g, eid)) return
      let ran = g.vocab.prop('session', 'task')
        ? await g.read(line`.session.task=${eid}&.fields=entity.eid`)
        : []
      if (ran.length) {
        found.ended.push({
          task: row,
          text: `${id(row)} is still open, and ${
            ran.map(id).join(', ')
          } ended without finishing it`,
          decide: '. It is yours to decide: start it again, give it a ' +
            'stronger model, split it into steps, or ask',
        })
        return
      }
      if (starts) {
        found.start.push(row)
        return
      }
    }
    found.tasks.push(row)
    found.claims.push({
      entity: row.entity,
      claim: { session },
      $was: { claim: { session: token(holder) } },
    })
  }
  for (let root of roots) {
    for (let dep of await awaitedBy(g, root.entity.eid)) {
      await visit(dep, [root])
    }
  }
  return found
}
