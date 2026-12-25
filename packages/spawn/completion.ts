// An ended CLI run leaves its report on its task and a knock about that task
// for whoever started it, or for the nearest session up that one's line once it is over
// (@yaks/session `reported`). The knock is ordinary session-bus delivery, so
// listen, hooks and native transcripts all hear the same receipt: one row
// carrying the whole report, which is the only knock its work on the task
// makes (@yaks/session's watch.ts).
//
// A provider's subagents run inside its process, so they end when it does. A
// run waits on its own background agents (./adapters.ts `claude.env`), but one
// stopped or crashed still takes them down while its last words say they are
// at work, so the receipt names each one that never settled, from its own
// transcript.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { signed } from '@yaks/graph/provenance'
import { human } from '@yaks/id'
import { settled, statusOf } from '@yaks/task'
import { PLAN_SPENT } from '@yaks/session/accounts'
import {
  children,
  cleanEnd,
  entryStatus,
  parked,
  parkedAsks,
  planWaits,
  publish,
  receiptOf,
  reported,
  reportOf,
  requested,
  speaking,
} from '@yaks/session'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let str = (v: unknown): string => v == null ? '' : String(v)
let s = (n: number) => n == 1 ? '' : 's'

/** The subagents a run started that did not settle before it ended, each
 * with its title and the status its entries leave. `since` is when the run's
 * request was made: an operator's session starts thousands of children over
 * weeks, and reading every one's status for one run's receipt held a worker's
 * reads for hours (tracker bug 0171159d). */
export let unfinished = async (
  g: Graph,
  session: string,
  since?: string,
): Promise<{ row: Bundle; status: string }[]> => {
  let kids = await children(g, session, since)
  let said = await Promise.all(kids.map(async (row) => ({
    row,
    status: await entryStatus(g, row.entity.eid),
  })))
  return said.filter(({ status }) => status != 'settled')
}

/** Knock whoever started a parked run about each task it parked on that
 * waits on a person (@yaks/session `parkedAsks`), once for that task and those
 * asks. Nobody else will answer them, so its starter hears at once, as it
 * would the run ending, and tells the person in the conversation rather than
 * leaving the ask silent on their board. */
let tellAsks = async (g: Graph, row: Bundle): Promise<void> => {
  if (!g.vocab.comp('knock')) return
  let session = row.entity.eid
  let asked = await parkedAsks(g, session)
  if (!asked.length) return
  let { to } = await reported(g, session)
  if (!to) return
  let name = human(g.vocab)
  let ids = [
    ...new Set(
      asked.flatMap(({ asks }) =>
        asks.map((b) => str(comp(b, 'filed')?.assignee))
      ),
    ),
  ]
  let who = new Map(
    (await g.get(ids, ['doc'])).map((b) => [
      b.entity.eid,
      str(comp(b, 'doc')?.title) || name(b),
    ]),
  )
  let report = await reportOf(g, row)
  let actor = await speaking(g, row)
  for (let { task, asks } of asked) {
    let eid = derivedEid(
      `spawn parked ${session} ${task.entity.eid} ${
        asks.map((b) => b.entity.eid).toSorted().join(' ')
      }`,
    )
    if ((await g.get([eid], ['knock']))[0]?.knock) continue
    let title = `${name(row)} — parked on ${name(task)}, waiting on a person`
    let list = asks.map((b) =>
      `- ${name(b)} ${str(comp(b, 'doc')?.title)} (for ${
        who.get(str(comp(b, 'filed')?.assignee))
      })`
    ).join('\n')
    let body = [title, list, report].filter(Boolean).join('\n\n')
    try {
      await g.apply(
        signed([{
          entity: { eid },
          doc: { title, body },
          knock: { target: to, about: task.entity.eid, outcome: 'open' },
          $was: { doc: { body: null } },
        }], actor),
        { trusted: true },
      )
    } catch (error) {
      if (!(error instanceof Stale)) throw error
    }
  }
}

/** Publish one completion per ended run. A parked run still owes work and
 * keeps its claim; its eventual final run publishes the receipt, and until
 * then its starter hears only what it waits on that a person must answer
 * ({@link tellAsks}). `costs` adds the run's model and cost, which this
 * computer's own runs say and a hosted store's do not. */
export let complete = async (
  g: Graph,
  session: string,
  costs = false,
): Promise<void> => {
  let [row] = await g.get([session], [
    'session',
    'process',
    'exit',
    'stop',
    'brief',
  ])
  if (!row || row.process && !row.exit) return
  if (!row.stop && await requested(g, session)) return
  if (comp(row, 'exit')?.reason == 'reboot' && !row.stop) return
  if (cleanEnd(row) && await parked(g, session)) return await tellAsks(g, row)
  let end = await receiptOf(g, session)
  if (!end) return
  let [ending] = await g.get([end.entity.eid], ['failed', 'content'])
  let spent = comp(ending, 'failed')?.reason == PLAN_SPENT
  if (!spent && !row.process) return
  let { tasks, to } = await reported(g, session)
  let notify = to && g.vocab.comp('knock') ? to : ''
  if (!tasks.length && !notify) return
  let name = human(g.vocab)
  // Only this run's subagents: those started since the request it answered.
  let through = comp(end, 'ask')?.through
  let [asked] = through == null || !g.vocab.comp('created')
    ? []
    : await g.get([String(through)], ['created'])
  let since = comp(asked, 'created')?.at
  let cut = await unfinished(
    g,
    session,
    since == null ? undefined : String(since),
  )
  let interrupted = row.stop ||
    comp(ending, 'failed')?.reason == 'Asked to stop'
  // A run its plan's limit cut off, with no other account to go on in,
  // waits on budget (./run.ts `waitOnPlan`).
  let waits = (await planWaits(g, [session])).get(session)
  // A run somebody stopped ended as they asked: the title says so first, so
  // its reader does not take the signal's exit code for a crash.
  let exited = `exited ${str(comp(row, 'exit')?.code)}`
  let title =
    `${name(row)} — ${
      spent
        ? 'plan capacity unavailable'
        : waits
        ? `waits on budget until ${waits}`
        : interrupted
        ? `asked to stop, ${exited}`
        : exited
    }` +
    (cut.length ? `, ${cut.length} unfinished subagent${s(cut.length)}` : '')
  let line = ({ row, status }: { row: Bundle; status: string }) =>
    `- ${name(row)} ${str(comp(row, 'doc')?.title)} (${status})`
  let stopped = cut.length
    ? `Its subagents stopped with it, their work unfinished:\n${
      cut.map(line).join('\n')
    }`
    : ''
  // A run that failed says why first, as its ending recorded it (./run.ts
  // `ended`): its last words are what it was doing, not what stopped it.
  let why = ending?.failed ? str(comp(ending, 'content')?.body) : ''
  let report = await reportOf(g, row)
  let wait = waits &&
    `No other account had room. At ${waits}, when an account has room ` +
      'again, you are knocked to resume it, rebrief it or stop it.'
  let body = [
    title,
    why && `Ended: ${why}`,
    wait,
    stopped,
    report != why && report,
  ].filter(Boolean).join('\n\n')
  await publish(g, row, {
    end: end.entity.eid,
    rested: cleanEnd(row) && !interrupted && !waits && !ending?.failed &&
      !cut.length,
    costs,
    title,
    body,
    outcome: (task) =>
      interrupted
        ? 'stopped'
        : waits
        ? 'open'
        : !cleanEnd(row) || ending?.failed
        ? 'failed'
        : cut.length || task?.task && !settled(statusOf(g.vocab, task))
        ? 'open'
        : 'settled',
  })
}
