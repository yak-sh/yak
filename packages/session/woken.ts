// A standing duty is a wake aimed at who is to do it (@yaks/wake's
// `wake{every, target, note}`, read by name). Each time the box's clock fires
// it, `session_woken` knocks once with the wake's note. A cron wake includes
// its firing date in the schedule's time zone. One that watches a query
// (`watch`) fires only when its rows changed, and says what changed.
//
// Aimed at a persona, it knocks the persona's operator: Shep's morning
// standup is `0 7 * * * America/Detroit`, the owner's morning in his time
// zone, and it reaches the session a person opened wearing Shep, else
// its project, where the knock waits for the next session at work
// (./listen.ts).
//
// Aimed at a session, it knocks that session, which hears it in its
// `yak session listen` (./listen.ts): an agent that sets a wake to come back
// to something later aims it at itself. Once that session is over, the knock
// goes to its project's operator, else its project ({@link targets}).
//
// Aimed at a topic, it knocks the session opened on that topic (@yaks/topic's
// `session.topic`, read by name too): a goal that is its own topic, as a
// project is, has one long-lived session that stays on it, which nobody opened
// by hand and so is no operator. A wake still to fire keeps that session from
// being marked over while it rests ({@link awaited}, ./ended.ts), so the
// session a daily wake reaches is the one that has not ended, not a run that
// once answered a question about the topic. One whose last turn failed (its
// provider refused, its retries ran out) still attends: the knock is said to
// it by name and opens its next turn (./bus.ts). Only a stop, which a person
// asked for, takes it off its topic.
//
// A wake with something to say never fails silently. Where nobody is found as
// above (a task no session was opened on, a session over with no project),
// the knock goes to the session holding what it is aimed at, else its
// project's operator, else its project, else whoever set the wake. With none
// of those it is left on what the wake is aimed at, saying nobody heard it; on
// the wake itself where that is a session, which a knock would reopen. A wake
// set for a person (`wake.for`) is the platform's scheduler's to deliver.
//
// A wake with a `brief` has a fresh session doing it (@yaks/harness), so its
// note reaches only a session that attends the target and is never passed on.
// When that session could not start or ended badly, its `occurrence` is marked
// failed, and `session_brief_failed` knocks whoever the wake would have
// reached, or been passed on to, with why ({@link unbriefed}).

import { line, sub } from '@yaks/query'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { PLAN_WAIT } from './plan-wait.ts'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { human } from '@yaks/id'
import { calendarDate, OCCURRENCE } from '@yaks/wake'
import { CLAIM, SESSION } from './comp.ts'
import { ends } from './listen.ts'
import { targets } from './watch.ts'

type G = Pick<Graph, 'vocab' | 'read' | 'get' | 'apply'>

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''

let message = (wake: Comp, at: string): string => {
  let note = str(wake.note)
  if (!note) return `a wake fired at ${at}`
  let day = calendarDate(str(wake.every), Date.parse(at))
  return day ? `Fired on ${day}. ${note}` : note
}

/** The session a wake aimed at `topic` reaches: the one opened on it that
 * has not ended or stopped, the one opened first where several have not. */
export let attending = async (g: G, topic: Eid): Promise<Eid | undefined> => {
  if (!g.vocab.prop(SESSION, 'topic')) return
  let open = await g.read(
    line`.${SESSION}.topic=${topic}&!${SESSION}.ended&.fields=${[
      `${SESSION}.ended`,
      'created.at',
    ]}`,
  )
  let gone = await ends(g, open)
  let opened = (b: Bundle) => str(comp(b, 'created').at) + b.entity.eid
  return open.filter((s) => (gone.get(s.entity.eid) ?? 'failed') == 'failed')
    .toSorted((a, b) => opened(a).localeCompare(opened(b)))[0]?.entity.eid
}

// A tool call, fresh brief, or record-only watch without a note can run
// without giving its target another turn (see `woken`).
let dueToKnock = (g: G) =>
  line`.wake.at&!wake.for&(.wake.note|(!wake.brief${
    sub(g.vocab.comp('call') ? line`&!call` : line``)
  }${
    sub(
      g.vocab.comp('watch')
        ? line`&(!watch.record_only|.watch.record_only=false)`
        : line``,
    )
  }))`

// Holders of what a noted wake is aimed at: nobody else being there, it knocks
// them ({@link instead}).
let holders = async (
  g: G,
  due: ReturnType<typeof sub>,
  session?: Eid,
): Promise<Eid[]> => {
  if (!g.vocab.comp(CLAIM)) return []
  let wakes = await g.read(
    line`${due}&.wake.note&!wake.brief&.wake.target.claim.session${
      sub(session ? line`&.wake.target.claim.session=${session}` : line``)
    } .fields=wake.target`,
  )
  if (!wakes.length) return []
  let held = await g.get(wakes.map((w) => str(comp(w, 'wake').target)), [CLAIM])
  return held.map((b) => str(comp(b, CLAIM).session))
    .filter((s) => !session || s == session)
}

/** Sessions reached by a wake still to fire: aimed at them, at their topic
 * ({@link attending}) or at what they hold. With `session`, only look for a
 * wake it will hear. */
export let awaited = async (g: G, session?: Eid): Promise<Set<Eid>> => {
  if (!g.vocab.comp('wake')) return new Set()
  let due = sub(dueToKnock(g))
  let direct = await g.read(
    line`${due}&.wake.target.session&!wake.target.session.ended${
      sub(session ? line`&.wake.target=${session} .limit=1` : line``)
    } .fields=wake.target`,
  )
  let reached = new Set([
    ...direct.map((w) => str(comp(w, 'wake').target)),
    ...await holders(g, due, session),
  ])
  if ((session && reached.has(session)) || !g.vocab.prop(SESSION, 'topic')) {
    return reached
  }
  let open = await g.read(
    line`.${SESSION}.topic&!${SESSION}.ended${
      sub(session ? line`&.entity.eid=${session}` : line``)
    } .fields=${SESSION}.topic`,
  )
  let topics = [...new Set(open.map((s) => str(comp(s, SESSION).topic)))]
  if (!topics.length) return reached
  let coming = await g.read(
    line`${due}&.wake.target=${topics}&.fields=wake.target`,
  )
  let aimed = [...new Set(coming.map((w) => str(comp(w, 'wake').target)))]
  for (let s of await Promise.all(aimed.map((topic) => attending(g, topic)))) {
    if (s && (!session || s == session)) reached.add(s)
  }
  return reached
}

// Whom a wake tells when nobody attends what it is aimed at, and the line that
// says so: the session holding it, else its project, else whoever set the wake
// ({@link targets}), else nobody: the knock is the record, on the target, or
// on the wake where a knock at the target would reopen a session.
let instead = async (g: G, wake: Eid, target: Eid, made: Comp) => {
  let [aim] = await g.get([target])
  let heard = async (eid: string) =>
    eid ? (await targets(g, [eid], new Set()))[0] : undefined
  let holder = str(comp(aim, CLAIM).session)
  let project = aim?.project
    ? target
    : str(comp(aim, 'filed').project) || str(comp(aim, 'goal').scope)
  let to = (await heard(holder) == holder ? holder : '') ||
    await heard(project) || await heard(str(made.via)) ||
    await heard(str(made.by))
  let name = aim ? human(g.vocab)(aim) : target
  return {
    to: to || (aim?.[SESSION] ? wake : target),
    lost: to
      ? `No session attends ${name}, so its wake comes to you.`
      : `Nobody heard this wake: no session attends ${name}.`,
  }
}

// Whom a wake aimed at `target` reaches: the session it is, its persona's
// operator, or the session opened on its topic. A session that is over and a
// persona with no operator are answered for by their project; with `present`,
// only a session that attends the target itself counts.
let reached = async (
  g: G,
  target: Eid,
  present = false,
): Promise<Eid | undefined> => {
  let [aim] = await g.get(
    [target],
    [SESSION, 'persona'].filter((c) => g.vocab.comp(c)),
  )
  if (!aim?.persona && !aim?.[SESSION]) return await attending(g, target)
  let [to] = await targets(g, [target], new Set())
  if (!present || !to || to == target) return to
  if (aim[SESSION]) return
  return (await g.get([to], [SESSION]))[0]?.[SESSION] ? to : undefined
}

/** The knock a wake owes for its latest firing: to the session it is aimed
 * at, to its persona's operator, or to the session opened on its topic, and
 * where that finds nobody, to whoever answers for what it is aimed at. None
 * where `eid` is no wake aimed at anything, it has not fired, that firing was
 * knocked for already, or it finds nobody and has nothing to say. */
export let woken = async (g: G, eid: Eid): Promise<Bundle[]> => {
  if (!g.vocab.comp('knock') || !g.vocab.comp('wake')) return []
  let [row] = await g.get(
    [eid],
    ['wake', 'fired', PLAN_WAIT, 'watch', 'call', 'created']
      .filter((c) => g.vocab.comp(c)),
  )
  let wake = comp(row, 'wake')
  let target = str(wake.target)
  let at = str(comp(row, 'fired').at)
  // One set for a person is its host's to run as them (@yaks/wake `wake_run`).
  if (!target || !at || wake.for) return []
  let knock = derivedEid(`session woken ${eid} ${at}`)
  if ((await g.get([knock], ['knock']))[0]?.knock) return []
  let resume = comp(row, PLAN_WAIT).resume == true
  if (resume && wake.at) return []
  let to = resume
    ? (await targets(g, [target], new Set(), false))[0]
    : await reached(g, target, !!wake.brief)
  // Release the wait in the same commit as the reset knock, so the bus
  // cannot deliver the backlog ahead of the resume note.
  let resumed: Bundle[] = resume
    ? [{
      entity: { eid },
      [PLAN_WAIT]: { resume: null },
      $was: {
        [PLAN_WAIT]: { resume: token(true) },
        wake: { at: token(null) },
        fired: { at: token(at) },
      },
    }]
    : []
  // A wake that watches a query fired because its rows changed: the knock
  // says what changed after the note.
  let changes = str(comp(row, 'watch').changes)
  // One that only makes a call or briefs a fresh session, or only records what
  // changed, says nothing to whoever it is aimed at.
  if (
    !resume && !str(wake.note) &&
    (row.call || wake.brief || comp(row, 'watch').record_only)
  ) return []
  // A timer with no words, or one an entity keeps on itself to be run again,
  // owes nobody who is not there; nor does one whose brief has a session on it.
  let owes = !resume && !wake.brief && target != eid &&
    (str(wake.note) || changes)
  let lost = !to && owes
    ? await instead(g, eid, target, comp(row, 'created'))
    : undefined
  if (!to && !lost) return resumed
  return [...resumed, {
    entity: { eid: knock },
    knock: { target: lost?.to ?? to },
    // A reset for an operator session belongs to that exact session, not its helper.
    ...resume && g.vocab.comp('routine') ? { routine: null } : {},
    doc: {
      body: [lost?.lost, message(wake, at), changes].filter(Boolean)
        .join('\n\n'),
    },
  }]
}

/** The knock owed when the session a wake's brief started could not start or
 * ended badly (`occurrence` marked failed): to whoever the wake reaches, else
 * whoever answers for what it is aimed at, saying why. None where the session
 * finished and only the call it was given to check had failed, nor for a wake
 * set for a person, which its host runs as them. */
export let unbriefed = async (g: G, eid: Eid): Promise<Bundle[]> => {
  if (!g.vocab.comp('knock') || !g.vocab.comp(OCCURRENCE)) return []
  let [run] = await g.get([eid])
  let ran = comp(run, OCCURRENCE)
  let reason = str(comp(run, 'failed').reason)
  if (!run?.failed || !ran.wake || reason && reason == ran.error) return []
  let [row] = await g.get([str(ran.wake)])
  let wake = comp(row, 'wake')
  if (!wake.brief || wake.for) return []
  // A wake aimed at nothing is about the entity carrying it.
  let target = str(wake.target) || row.entity.eid
  let knock = derivedEid(`session brief failed ${eid}`)
  if ((await g.get([knock], ['knock']))[0]?.knock) return []
  let to = await reached(g, target)
  let lost = to
    ? undefined
    : await instead(g, row.entity.eid, target, comp(row, 'created'))
  let name = human(g.vocab)
  return [{
    entity: { eid: knock },
    knock: { target: to ?? lost?.to },
    doc: {
      body: [
        lost?.lost,
        `The session ${name(row)} started on its brief (${
          name(run)
        }) failed, ` +
        `so what the brief asks is not done: ${reason || 'no reason given'}`,
        str(wake.note),
      ].filter(Boolean).join('\n\n'),
    },
  }]
}

/** The code behind `session_brief_failed`. */
export let failedBrief = async (g: G, eid: Eid): Promise<void> => {
  let owed = await unbriefed(g, eid)
  if (owed.length) await g.apply(owed, { trusted: true })
}

/** The code behind `session_woken`. */
export let knock = async (g: G, eid: Eid): Promise<void> => {
  let owed = await woken(g, eid)
  if (!owed.length) return
  try {
    await g.apply(owed, { trusted: true })
  } catch (error) {
    if (!(error instanceof Stale) || error.eid != eid) throw error
  }
}
