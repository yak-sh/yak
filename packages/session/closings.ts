// What a run closed besides the task it reports on, said once in its report:
// whoever started the run hears of those tasks there and is knocked for none
// of them (./watch.ts `told`).
import { type Built, line, sub } from '@yaks/query'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { calledIn } from './child-notice.ts'
import { briefTask } from './opening.ts'

// How far down a run's helpers are followed, as ./watch.ts follows them up.
let DEPTH = 8

// How many tasks are named; the rest are only counted.
let NAMED = 10

// The sessions `ids` started: helpers and forks, and runs a call started.
let startedFrom = async (g: Graph, ids: Eid[]): Promise<Eid[]> =>
  (await Promise.all([
    g.vocab.comp('spawned')
      ? g.read(line`.spawned.parent=${ids}&.fields=entity.eid`)
      : [],
    g.vocab.prop('session', 'source') && g.vocab.comp('created')
      ? g.read(line`.session.source&.created.via=${ids}&.fields=entity.eid`)
      : [],
  ])).flat().map((b) => b.entity.eid)

// A run and everything started under it.
let family = async (g: Graph, run: Eid): Promise<Eid[]> => {
  let all = new Set([run])
  let next = [run]
  for (let n = 0; next.length && n < DEPTH; n++) {
    next = [...new Set(await startedFrom(g, next))].filter((s) => !all.has(s))
    for (let s of next) all.add(s)
  }
  return [...all]
}

/** Whether anything came of `run` after `since`, when it last reported on
 * `task`: it, or what it started, wrote the task or commented on it, closed
 * any task or landed a commit. Its own report (`knock.outcome`) is no such
 * comment. */
export let worked = async (
  g: Graph,
  run: Eid,
  task: Eid,
  since: string,
): Promise<boolean> => {
  let by = await family(g, run)
  let any = async (q: Built) =>
    (await g.read(line`${sub(q)}&.limit=1`)).length > 0
  let said = await g.read(
    line`.comment.target=${task}&.created.via=${by}&.created.at>${since}&.fields=knock.outcome`,
  )
  if (said.some((b) => (b.knock as Comp | undefined)?.outcome == null)) {
    return true
  }
  for (let mark of ['completed', 'cancelled']) {
    if (
      g.vocab.prop(mark, 'via') &&
      await any(line`.task&.${mark}.via=${by}&.${mark}.at>${since}`)
    ) return true
  }
  if (
    g.vocab.comp('commit') &&
    await any(line`.commit&.created.via=${by}&.created.at>${since}`)
  ) return true
  return !!g.vocab.prop('updated', 'via') &&
    await any(
      line`.entity.eid=${task}&.updated.via=${by}&.updated.at>${since}`,
    )
}

/** One line counting the tasks `run`, and what it started, completed or
 * cancelled, leaving out `except`, which its report is about, and the tasks
 * made from the words its helpers were sent, which close as each reports;
 * empty where there were none. */
export let closings = async (
  g: Graph,
  run: Eid,
  except: Eid[] = [],
): Promise<string> => {
  if (!g.vocab.comp('task')) return ''
  let by = await family(g, run)
  let known = new Set([...except, ...by.map(briefTask)])
  let marked = async (mark: 'completed' | 'cancelled'): Promise<Bundle[]> =>
    g.vocab.prop(mark, 'via')
      ? (await g.read(line`.task&.${mark}.via=${by}&.fields=entity`))
        .filter((b) => !known.has(b.entity.eid))
      : []
  let cancelled = await marked('cancelled')
  let off = new Set(cancelled.map((b) => b.entity.eid))
  let done = (await marked('completed')).filter((b) => !off.has(b.entity.eid))
  let all = [...done, ...cancelled]
  if (!all.length) return ''
  let counts = [
    done.length && `${done.length} done`,
    cancelled.length && `${cancelled.length} cancelled`,
  ].filter(Boolean).join(', ')
  let names = all.slice(0, NAMED).map((b) => calledIn(g, b)).join(', ')
  let more = all.length > NAMED ? ` and ${all.length - NAMED} more` : ''
  return `This run also closed ${all.length} other task${
    all.length == 1 ? '' : 's'
  } (${counts}): ${names}${more}.`
}
