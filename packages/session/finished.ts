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
import { type Built, line, sub } from '@yaks/query'
import { settled, statusOf } from '@yaks/task'
import { answerOf, type Naming } from './answer.ts'
import { closings, worked } from './closings.ts'
import { costLine } from './cost-line.ts'
import { landedLine } from './landed.ts'
import { keptBy } from './conversation-task.ts'
import { forkAnswer } from './fork.ts'
import { briefTask } from './opening.ts'
import { passes } from './turn.ts'
import { topOf, workingChildren } from './working.ts'
import { endOf, entryStatus, saidOf } from './reach.ts'
import { textOf } from './state.ts'
import { parked } from './wake.ts'
import { reported, startedBy } from './watch.ts'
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
  /** it came to rest by itself, neither failed, stopped nor cut short: told
   * again only where something was done or asked since its last report */
  rested?: boolean
  /** say its model and cost (./run.ts `Runner.costs`) */
  costs?: boolean
}

// Whether a run was given words since `since` that its report answers: by
// whoever started it, by a person, or straight into its transcript. News its bus
// said, its own children's reports and a note another agent sent it are not:
// the note is kept on the task under its sender (./asks.ts), which is how one
// is told, since the input itself is written through the run.
let asked = async (
  g: Graph,
  session: Eid,
  task: Eid,
  since: string,
): Promise<boolean> => {
  let without = ['output', 'system', 'notice', 'delivery', 'woken', 'stop']
    .filter((c) => g.vocab.comp(c))
    .reduce<Built>(
      (q, c) => line`${sub(q)}&!${c}`,
      line`.entry.session=${session}&.content&.created.at>${since}`,
    )
  let starter = await startedBy(g, session)
  let given = await g.read(
    line`${sub(without)}&.using&!intake&.fields=created.at`,
  )
  if (given.length) {
    let notes = await g.read(
      line`.comment.target=${task}&.knock.target=${session}&.created.at>${since}&.fields=created.at,created.via`,
    )
    let others = new Set(
      notes.map((b) => comp(b, 'created'))
        .filter((c) => c?.via && c.via != starter).map((c) => str(c?.at)),
    )
    if (given.some((b) => !others.has(str(comp(b, 'created')?.at)))) return true
  }
  let ids = (await g.read(line`${sub(without)}&.intake&.fields=intake.item`))
    .map((b) => str(comp(b, 'intake')?.item)).filter(Boolean)
  if (!ids.length) return false
  let made = (await g.get(ids, ['created'])).map((b) => comp(b, 'created'))
  if (starter && made.some((c) => c?.via == starter)) return true
  let writers = [...new Set(made.map((c) => str(c?.by)).filter(Boolean))]
  return writers.length > 0 && !!g.vocab.comp('person') &&
    (await g.get(writers, ['person'])).some((b) => b.person)
}

// Whether a run at rest has already told `task` all it has to: it let the task
// go, its newest report there was of a run at rest too, and nothing came of it
// since. A turn woken by a message or by news it only read ends so.
let repeats = async (g: Graph, session: Eid, task: Eid): Promise<boolean> => {
  if (!g.vocab.comp('knock') || !g.vocab.prop('created', 'via')) return false
  let [last] = await g.read(
    line`.comment.target=${task}&.created.via=${session}&.knock.outcome&.order=-created.at&.limit=1&.fields=created.at,knock.outcome`,
  )
  let at = str(comp(last, 'created')?.at)
  if (!at || !['settled', 'open'].includes(str(comp(last, 'knock')?.outcome))) {
    return false
  }
  let [held] = await g.get([task], ['claim'])
  if (comp(held, 'claim')?.session == session) return false
  // One its plan's limit cut off reports `open` too, with its work to go on.
  let [cut] = await g.read(
    line`.entry.session=${session}&.stop&.created.at<=${at}&.order=-entry.seq&.limit=1&*`,
  )
  return !cut?.failed && !await worked(g, session, task, at) &&
    !await asked(g, session, task, at)
}

/**
 * Publish a run's end: a comment on each task it worked, which is also the
 * knock to whoever started it, or the knock alone where it worked none. Once
 * per end, so telling it again writes nothing, and a run that came to rest
 * again with nothing done or asked of it since its last report writes none. The
 * body ends with the run's model and cost where asked (./cost-line.ts) and what
 * else it closed (./closings.ts).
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
  { end, title, body, outcome, rested, costs }: Ending,
): Promise<void> => {
  let session = row.entity.eid
  let { tasks, to } = await reported(g, session)
  let notify = to && g.vocab.comp('knock') ? to : ''
  let actor = await speaking(g, row)
  let closed = await closings(g, session, tasks)
  for (let target of tasks.length ? tasks : ['']) {
    if (!target && !notify) continue
    let eid = derivedEid(`spawn completion ${session} ${end} ${target}`)
    if ((await g.get([eid], ['doc']))[0]?.doc) continue
    if (rested && target && await repeats(g, session, target)) continue
    let [task] = target ? await g.get([target]) : []
    let how = outcome(task)
    let cost = costs &&
      await costLine(g, session, { task: target, status: how })
    let landed = costs && await landedLine(g, session)
    let text = [body, landed, cost, closed].filter(Boolean).join('\n\n')
    try {
      await g.apply(
        signed([{
          entity: { eid },
          doc: { title, body: text },
          ...target ? { comment: { target } } : {},
          // What it tells of is the task the run worked, so whoever hears
          // the knock elsewhere (@yaks/tunnel/effects) knows which run ended.
          ...notify
            ? {
              knock: {
                target: notify,
                outcome: how,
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

/** A helper's report, kept on the task it was assigned. Its parent is
 * told by the child's own receipt (./children.ts `deliverChild`), so where the
 * graph knocks, the comment names that parent as told already and a watcher
 * rings it no second time (./watch.ts `told`). A task made from the words a
 * caller sent is done once its helper is; any other is its holder's to close. */
export let kept = async (
  g: Graph,
  row: Bundle,
  costs = false,
): Promise<void> => {
  let session = row.entity.eid
  let target = str(comp(row, 'session')?.task)
  if (!target || row.fork || !g.vocab.comp('comment')) return
  let status = await entryStatus(g, session)
  if (!ENDS.includes(status)) return
  if (
    status == 'settled' &&
    (await workingChildren(g, session) || await parked(g, session))
  ) return
  let last = status == 'settled' && await saidOf(g, session) ||
    await endOf(g, session, status)
  if (!last) return
  let eid = derivedEid(`helper report ${session} ${last.entity.eid}`)
  if ((await g.get([eid], ['doc']))[0]?.doc) return
  let [task] = await g.get([target])
  if (!task?.task) return
  let why = status == 'settled' ? '' : `Its helper ${status}.`
  let body = [
    why,
    await reportOf(g, row),
    costs && await landedLine(g, session),
    costs && await costLine(g, session, { task: target, status }),
    await closings(g, session, [target]),
  ].filter(Boolean).join('\n\n')
  let parent = str(comp(row, 'spawned')?.parent)
  let told = parent && g.vocab.comp('knock') && g.vocab.comp('notified')
  let closes = status == 'settled' && target == briefTask(session) &&
    !settled(statusOf(g.vocab, task))
  try {
    await g.apply(
      signed([
        {
          entity: { eid },
          doc: { body },
          comment: { target },
          ...told
            ? { knock: { target: parent, about: target }, notified: {} }
            : {},
          $was: { doc: { body: null } },
        },
        ...closes ? [{ entity: { eid: target }, completed: {} }] : [],
      ], await speaking(g, row)),
      { trusted: true },
    )
  } catch (error) {
    if (!(error instanceof Stale)) throw error
  }
}

/** The comment that keeps the answer ending at `mark` on the task of its
 * conversation: one for each time the conversation was given words. */
export let answerEid = (mark: Eid): Eid => derivedEid('operator-answer|' + mark)

/** Keep a conversation's answer on the task that keeps the conversation
 * (./conversation-task.ts), once: its own, or that of a fork answering words
 * said in it. A helper's report is kept on its own task instead ({@link kept}),
 * and a turn that chose to say nothing leaves nothing. `replied` reads the
 * reply said while newer words wait (./answer.ts `answerOf`). */
export let answered = async (
  g: Graph,
  session: Eid,
  naming?: Naming,
  replied = false,
): Promise<void> => {
  let [row] = await g.get([session])
  if (!row?.native || row.occurrence || !g.vocab.comp('comment')) return
  let task = await keptBy(g, await topOf(g, session))
  if (!task) return
  let fork = row.fork ? await forkAnswer(g, row) : undefined
  if (!fork && row.spawned && comp(row, 'spawned')?.quiet == null) return
  let { text, mark } = await answerOf(g, session, naming, replied)
  let end = fork?.mark ?? mark
  if (!end || !text.trim() || passes(text)) return
  let eid = answerEid(end.entity.eid)
  if ((await g.get([eid], ['doc']))[0]?.doc) return
  try {
    await g.apply(
      signed([{
        entity: { eid },
        doc: { body: text },
        comment: { target: task },
        $was: { doc: { body: null } },
      }], await speaking(g, row)),
      { trusted: true },
    )
  } catch (error) {
    if (!(error instanceof Stale)) throw error
  }
}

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
export let finished = async (
  g: Graph,
  session: Eid,
  costs = false,
): Promise<void> => {
  let [row] = await g.get([session])
  if (!row?.native || row.helping || row.fixer) return
  if (row.spawned) return await kept(g, row, costs)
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
    rested: status == 'settled',
    costs,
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
