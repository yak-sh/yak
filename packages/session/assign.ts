// How an agent is started on purpose: the task it takes, its claim, the session
// and what that opens on, committed in one write. A model's `spawn` and `fork`,
// a host's helpers (./children.ts) and `session_spawn` (@yaks/spawn) all start
// here. What differs between them is data the caller lends: which provider,
// model and account answer (`choose`), what its session's row carries (where it
// runs, whose child it is), and who is asking.

import type { Actor, Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { signed } from '@yaks/graph/provenance'
import { linking } from '@yaks/edge'
import { human } from '@yaks/id'
import { quoted } from '@yaks/memory'
import { ask } from './asks.ts'
import { adding, briefing, briefTask, holding, others } from './opening.ts'
import { type Settings, spendAlerts } from './spend-alert.ts'
import { taking } from './takeover.ts'
import { carrying, handing } from './wake.ts'
import { speaking } from './who.ts'

/** What the caller chose for a run, asked for just before it is written. */
export type Choice = {
  /** the provider, model, account and effort its first request names; none
   * where nothing here runs it */
  using?: Comp
  /** the components its session carries */
  session: Omit<Bundle, 'entity'>
  /** the components its first input carries beside its words */
  input?: Omit<Bundle, 'entity'>
  /** rows committed with it, ahead of its input */
  rows?: Bundle[]
}

/** An agent to start. */
export type Start = {
  /** the session's eid */
  session: Eid
  /** its first input's eid (default a new one) */
  input?: Eid
  /** the task it takes, as whoever starts it reads it */
  task?: Bundle
  /** the task is new, and is written with the run, so a refused start files
   * nothing */
  files?: boolean
  /** words sent beside the task, which are kept on it */
  words?: string
  /** what it opens on in place of its task's own words: a fork, which has the
   * conversation already */
  opens?: string
  /** memories the work comes from, cited and quoted */
  from?: Eid[]
  /** the session starting it */
  parent?: Eid
  /** the graph as the starter may read it, where that is less than the whole */
  sight?: Graph
  /** what it is told about holding its task goes in an entry of its own, so
   * its request is the task's words alone */
  apart?: boolean
  /** who the rows are signed as (default unsigned) */
  actor?: Actor | null
  /** the spend alerts and limits set on it */
  spend?: Settings
  /** a run already on the task is told to go on, and none is started. Without
   * it a task somebody is on refuses the start: that run may work for someone
   * else, whose authority the starter's words must not borrow. */
  carry?: boolean
  /** the turn the choice and the write share with other starts */
  turn?: <T>(work: () => Promise<T>) => Promise<T>
  choose: () => Choice | Promise<Choice>
}

let lines = (...parts: (string | undefined)[]) =>
  parts.filter(Boolean).join('\n\n')

let sign = (run: Start, rows: Bundle[]): Bundle[] =>
  run.actor ? signed(rows, run.actor) : rows

let alerts = async (g: Graph, run: Start, session: Eid): Promise<Bundle[]> =>
  run.spend?.alert == null && run.spend?.limit == null ? [] : await spendAlerts(
    g,
    session,
    run.actor ??
      (run.parent ? await speaking(g, { entity: { eid: run.parent } }) : null),
    run.spend,
  )

// Give the run already on the task the words: a new one would be a second
// writer. Only a run starting under the write refuses it, and it is then still
// the run on this task.
let carried = async (
  g: Graph,
  run: Start,
  task: Bundle,
  quotes: string,
): Promise<Eid | undefined> => {
  let { eid } = task.entity
  let on = await carrying(g, eid)
  // A starter is not told what it just said: `taking` decides whether its claim
  // passes to a new run.
  if (!on || on == run.parent) return
  let input = crypto.randomUUID()
  let told = ['comment', 'knock', 'notified'].every((c) => g.vocab.comp(c))
  try {
    await g.apply(sign(run, [
      ...await handing(
        g,
        on,
        eid,
        lines(run.words || `Carry on with ${human(g.vocab)(task)}.`, quotes),
        { eid: input },
      ),
      ...linking(input, 'cites', run.from ?? []),
      // Said to the run above already, so it knocks nobody.
      ...run.words && told
        ? [{
          ...ask(on, eid, run.words, run.actor?.via ?? run.actor?.by),
          notified: {},
        }]
        : [],
    ]))
  } catch (error) {
    if (!(error instanceof Stale)) throw error
    return await carried(g, run, task, quotes)
  }
  let set = await alerts(g, run, on)
  if (set.length) await g.apply(set)
  return on
}

/**
 * Start an agent, or, where `carry` says so, hand its words to the run already
 * on the task. Answers the session at work, and whether it was `carried` on.
 * The claim is guarded: a task a run still going holds refuses the start, and
 * one whose holder came to rest, or that the starter holds without having been
 * started for it, passes to this run (`taking`).
 *
 * ```ts
 * import { assign } from '@yaks/session'
 *
 * // await assign(graph, {
 * //   session: crypto.randomUUID(),
 * //   task,
 * //   choose: () => ({ using: { provider, model }, session: { native: {} } }),
 * // })
 * ```
 */
export let assign = async (
  g: Graph,
  run: Start,
): Promise<{ session: Eid; carried: boolean }> => {
  let { session, task, from = [] } = run
  let quotes = await quoted(g, from)
  if (task && run.carry && !run.files) {
    let on = await carried(g, run, task, quotes)
    if (on) return { session: on, carried: true }
  }
  let kept = task && run.words ? adding(task, run.words) : undefined
  let on = kept?.task ?? task
  let seen = run.sight ?? g
  let held = '', opens = run.opens
  if (on && opens == null) {
    held = lines(
      await holding(seen, on, on.entity.eid == briefTask(session)),
      await others(g, on.entity.eid, run.parent),
    )
    opens = (await briefing(seen, [on]))[0]
  }
  let input = run.input ?? crypto.randomUUID()
  let turn = run.turn ?? ((work) => work())
  await turn(async () => {
    // Taken before the choice, which may start a run on another machine: a
    // task somebody is on is refused with nothing started anywhere.
    let claim = on ? [await taking(g, on.entity.eid, session, run.parent)] : []
    let { using, session: row, input: more, rows = [] } = await run.choose()
    await g.apply(
      sign(run, [
        ...await alerts(g, run, session),
        ...rows,
        ...held && run.apart
          ? [{
            entity: { eid: derivedEid(session + ':task') },
            entry: { session },
            prompt: { scope: 'local', source: 'harness:task' },
            content: { body: held },
          }]
          : [],
        ...on && run.files
          ? [on, ...linking(on.entity.eid, 'cites', from)]
          : kept
          ? [kept.edit]
          : [],
        ...claim,
        {
          ...row,
          entity: { eid: session },
          session: {
            ...row.session as Comp | undefined,
            ...on ? { task: on.entity.eid } : {},
          },
        },
        {
          ...more,
          entity: { eid: input },
          entry: { ...more?.entry as Comp | undefined, session },
          content: {
            body: lines(run.apart ? undefined : held, opens, quotes),
          },
          ...using ? { using } : {},
        },
        ...linking(input, 'cites', from),
      ]),
      // A handoff of a claim is a trusted write.
      { trusted: true },
    )
  })
  return { session, carried: false }
}
