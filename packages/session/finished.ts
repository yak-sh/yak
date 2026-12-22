// A run's end, told where its starter hears it: the report as a comment on
// each task it worked, and one knock about it to whoever started the run
// (./watch.ts `reported`). An outside CLI's run is told so when its process
// exits (@yaks/spawn completion); a native run a spawn started, each time its
// transcript ends a turn ({@link finished}), which the runner asks of every
// transcript that ends (./run.ts). Both write the same receipt, so a starter
// hears one kind of report wherever the agent ran.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { signed } from '@yaks/graph/provenance'
import { human } from '@yaks/id'
import { settled, statusOf } from '@yaks/task'
import { workingChildren } from './children.ts'
import { endOf, entryStatus, saidOf } from './reach.ts'
import { textOf } from './state.ts'
import { parked } from './wake.ts'
import { reported } from './watch.ts'
import { speaking } from './who.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let str = (v: unknown): string => v == null ? '' : String(v)

/** The account a session wrote, otherwise what it said last ({@link saidOf}).
 * Tool results and private reasoning are never the report of its work. */
export let reportOf = async (g: Graph, row: Bundle): Promise<string> => {
  let brief = str(comp(row, 'brief')?.text)
  if (brief) return brief
  let said = await saidOf(g, row.entity.eid)
  return said ? textOf(said) : ''
}

/** What one end of a run publishes: its title and body, the entry that ended
 * it (one receipt per end), and its outcome for each task it worked. */
export type Ending = {
  end: Eid
  title: string
  body: string
  outcome: (task: Bundle | undefined) => string
}

/**
 * Publish a run's end: a comment on each task it worked, which is also the
 * knock to whoever started it, or the knock alone where it worked none. Once
 * per end, so telling it again writes nothing.
 *
 * ```ts
 * import { publish } from '@yaks/session'
 *
 * // await publish(graph, row, { end, title, body, outcome: () => 'settled' })
 * ```
 */
export let publish = async (
  g: Graph,
  row: Bundle,
  { end, title, body, outcome }: Ending,
): Promise<void> => {
  let session = row.entity.eid
  let { tasks, to } = await reported(g, session)
  let notify = to && g.vocab.comp('knock') ? to : ''
  let actor = await speaking(g, row)
  for (let target of tasks.length ? tasks : ['']) {
    if (!target && !notify) continue
    let eid = derivedEid(`spawn completion ${session} ${end} ${target}`)
    if ((await g.get([eid], ['doc']))[0]?.doc) continue
    let [task] = target ? await g.get([target]) : []
    try {
      await g.apply(
        signed([{
          entity: { eid },
          doc: { title, body },
          ...target ? { comment: { target } } : {},
          // What it tells of is the task the run worked, so whoever hears
          // the knock elsewhere (@yaks/tunnel/effects) knows which run ended.
          ...notify
            ? {
              knock: {
                target: notify,
                outcome: outcome(task),
                ...target ? { about: target } : {},
              },
            }
            : {},
          $was: { doc: { body: null } },
        }], actor),
        { trusted: true },
      )
    } catch (error) {
      if (!(error instanceof Stale)) throw error
    }
  }
}

// The statuses a native turn ends with.
let ENDS = ['settled', 'failed', 'stopped']

/**
 * Tell a native run a spawn started that its turn ended, as an outside run's
 * exit is told: not a harness child (`spawned`, whose parent the runner tells
 * itself), a helper or a fixer, only a session whose source is the call that
 * spawned it. A turn that settled while its own children work, or parked on
 * what it waits for, has not ended its work and tells nothing yet.
 *
 * ```ts
 * import { finished } from '@yaks/session'
 *
 * // await finished(graph, session)
 * ```
 */
export let finished = async (g: Graph, session: Eid): Promise<void> => {
  let [row] = await g.get([session])
  if (!row?.native || row.spawned || row.helping || row.fixer) return
  let source = str(comp(row, 'session')?.source)
  let [call] = source ? await g.get([source], ['call']) : []
  if (!call?.call) return
  let status = await entryStatus(g, session)
  if (!ENDS.includes(status)) return
  if (
    status == 'settled' &&
    (await workingChildren(g, session) || await parked(g, session))
  ) return
  // One receipt per end: a settled turn is told by what it said, any other by
  // what ended it (./reach.ts `endOf`), so whatever is written afterwards (a
  // close-out input, a late result) tells it no second time.
  let last = status == 'settled' && await saidOf(g, session) ||
    await endOf(g, session, status)
  if (!last) return
  let why = status == 'failed' ? textOf(last) : ''
  let report = await reportOf(g, row)
  await publish(g, row, {
    end: last.entity.eid,
    title: `${human(g.vocab)(row)} — ${status}`,
    body: [
      `${human(g.vocab)(row)} — ${status}`,
      why && `Ended: ${why}`,
      report != why && report,
    ].filter(Boolean).join('\n\n'),
    outcome: (task) =>
      status != 'settled'
        ? status
        : task?.task && !settled(statusOf(g.vocab, task))
        ? 'open'
        : 'settled',
  })
}
