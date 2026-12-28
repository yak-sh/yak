// The one queue for capacity. A step that finds no subscription with room
// (./react.ts) and a start the machine has no room for (@yaks/spawn) wear
// `room_wait` on their session, refreshed each time they ask and gone once
// they start. When capacity frees, the most urgent goes, never the one that
// waited longest (./waits.ts `sooner`): a step that finds room gives way to
// more urgent work waiting for the same thing, its `lane`. Work in another
// lane could not use the room, so nothing waits for it.
//
// A run that waited asks whether its task still wants it, and one that waited
// a day is put back: stopped, its task let go, and the operator knocked to
// decide again, since what it was told is a day old. A conversation a person
// is waiting on is neither: silence is no answer.

import type { Bundle, Comp, Eid, Graph, ReadTx } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/guard'
import { human } from '@yaks/id'
import {
  absent,
  and,
  eq,
  fields,
  limit,
  line,
  order,
  present,
  want,
} from '@yaks/query'
import { settled, statusComps, statusOf } from '@yaks/task'
import type { Vocab } from '@yaks/vocab'
import { CLAIM, SESSION } from './comp.ts'
import { operatorOf, worksFor } from './listen.ts'
import { ASK, ENTRY, STOP_ENTRY } from './native.ts'
import {
  because,
  lineup,
  PERSON,
  sooner,
  urgency,
  type Wait,
  waitOf,
  WAITS,
} from './waits.ts'

/** How long a run may wait before it is put back as its task (ms). */
export let STALE = 24 * 60 * 60_000

/** How long a run that found no room waits before it asks again (ms). */
export let ASK_AGAIN = 60_000

/** How long a run that found room, with more urgent work ahead of it, waits
 * before it looks again (ms). */
export let GIVE_WAY = 5_000

type Reads = Pick<ReadTx, 'read' | 'get'>

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let when = (v: unknown): number => Date.parse(String(v)) || 0
let iso = (ms: number) => new Date(ms).toISOString()

/** The words the turn a session owes answers: what it was given since it last
 * asked, or mid-turn, what the turn began on. */
let owedWords = async (tx: Reads, vocab: Vocab, session: Eid) => {
  let has = (name: string) => !!vocab.comp(name)
  let of = eq(`${ENTRY}.session`, session)
  let inputs = await tx.read(and(
    of,
    present('content'),
    ...['output', 'call', 'result', 'notice', ASK, STOP_ENTRY, 'refusal']
      .filter(has).map((name) => absent(name)),
    // A read answers only the components it names.
    ...['created', 'using', 'intake'].filter(has).map(want),
    order(`-${ENTRY}.seq`),
    limit(10),
  ))
  let [ask] = has(ASK)
    ? await tx.read(and(
      of,
      present(ASK),
      order(`-${ENTRY}.seq`),
      limit(1),
      fields(`${ENTRY}.seq`),
    ))
    : []
  let seq = (b: Bundle) => Number(comp(b, ENTRY).seq)
  let fresh = ask ? inputs.filter((b) => seq(b) > seq(ask)) : inputs
  return fresh.length ? fresh : inputs.slice(0, 1)
}

// Whether a person waits on any of these words: they wrote them, or wrote the
// item they pass on, or the work was started as `realtime`.
let personal = async (tx: Reads, vocab: Vocab, words: Bundle[]) => {
  if (words.some((b) => comp(b, 'using').realtime === true)) return true
  if (!vocab.comp('person') || !vocab.comp('created')) return false
  let ids = (values: unknown[]) => [
    ...new Set(values.filter((v): v is string => typeof v == 'string')),
  ]
  let items = ids(words.map((b) => comp(b, 'intake').item))
  let by = ids(
    [...words, ...items.length ? await tx.get(items, ['created']) : []]
      .map((b) => comp(b, 'created').by),
  )
  return by.length > 0 &&
    (await tx.get(by, ['person'])).some((b) => b?.person)
}

type Work = { row?: Bundle; task?: Bundle; words: Bundle[]; urgency: number }

// Each session, the task it is on, and how urgent that makes it.
let workOf = async (
  tx: Reads,
  vocab: Vocab,
  sessions: Eid[],
): Promise<Map<Eid, Work>> => {
  let has = (name: string) => !!vocab.comp(name)
  let tasked = has('task')
  let [rows, held] = await Promise.all([
    tx.get(sessions, [SESSION, 'fixer', 'native'].filter(has)),
    tasked && has(CLAIM)
      ? tx.read(
        line`.task&.${CLAIM}.session=${sessions}&.fields=${CLAIM}.session`,
      )
      : [],
  ])
  let row = new Map(rows.filter(Boolean).map((b) => [b.entity.eid, b]))
  let on = new Map(
    held.map((b) => [String(comp(b, CLAIM).session), b.entity.eid]),
  )
  let taskOf = (s: Eid) =>
    String(comp(row.get(s), SESSION).task ?? on.get(s) ?? '')
  let ids = [...new Set(sessions.map(taskOf).filter(Boolean))]
  let tasks = new Map(
    (tasked && ids.length
      ? await tx.get(
        ids,
        [
          ...new Set([...statusComps(vocab), CLAIM, 'filed']),
        ].filter(has),
      )
      : []).filter((b) => b?.task).map((b) => [b.entity.eid, b]),
  )
  return new Map(
    await Promise.all(sessions.map(async (s): Promise<[Eid, Work]> => {
      let task = tasks.get(taskOf(s))
      let words = await owedWords(tx, vocab, s)
      return [s, {
        row: row.get(s),
        task,
        words,
        urgency: urgency({
          met: comp(row.get(s), 'fixer').met === true,
          person: await personal(tx, vocab, words),
          priority: comp(task, 'filed').priority,
        }),
      }]
    })),
  )
}

/** How urgent each session's work is (./waits.ts `urgency`). */
export let urgencies = async (
  tx: Reads,
  vocab: Vocab,
  sessions: Eid[],
): Promise<Map<Eid, number>> =>
  new Map(
    [...sessions.length ? await workOf(tx, vocab, sessions) : []]
      .map(([s, w]) => [s, w.urgency]),
  )

/** Whether a person waits on the words this session owes an answer to. */
export let personWaits = async (g: Graph, session: Eid): Promise<boolean> =>
  (await urgencies(g, g.vocab, [session])).get(session)! <= PERSON

let marked = (g: Graph) => g.read(line`.${WAITS}&.fields=${WAITS}`)

/** What waits for capacity now, first to start first. */
export let queued = async (g: Graph, now: number): Promise<Wait[]> =>
  g.vocab.comp(WAITS) ? lineup(await marked(g), now) : []

/** Take a session out of the queue. */
export let leave = async (g: Graph, session: Eid): Promise<void> => {
  await g.apply([{ entity: { eid: session }, [WAITS]: null }], {
    trusted: true,
    stamp: false,
  })
}

// When a session was last given words (ms).
let givenAt = (words: Bundle[]): number =>
  Math.max(0, ...words.map((b) => when(comp(b, 'created').at)))

// Why a run's task stopped wanting it while it waited, if it did. Words given
// after the task ended are work of their own.
let unwanted = async (
  g: Graph,
  session: Eid,
  { task, words }: Work,
  since: number,
): Promise<string | undefined> => {
  if (!task) return
  let id = human(g.vocab)(task)
  let during = (at: unknown) => when(at) > Math.max(since, givenAt(words))
  let status = statusOf(g.vocab, task)
  if (
    settled(status) &&
    (during(comp(task, 'completed').at) || during(comp(task, 'cancelled').at))
  ) return `${id} is ${status}`
  let claim = comp(task, CLAIM)
  if (
    claim.session && claim.session != session && during(claim.at) &&
    comp((await g.get([String(claim.session)], [SESSION]))[0], SESSION)
        .ended !== true
  ) return `another session took ${id}`
  if (!['supersedes', 'edge', 'created'].every((c) => g.vocab.comp(c))) return
  let by = await g.read(
    line`.supersedes&.edge.to=${task.entity.eid}&.fields=created.at`,
  )
  if (by.some((b) => during(comp(b, 'created').at))) {
    return `${id} was superseded`
  }
}

// End a run that waited, unstarted, and let its tasks go.
let end = async (
  g: Graph,
  session: Eid,
  { row }: Work,
  why: string,
  more: Bundle[] = [],
) => {
  let held = g.vocab.comp('task') && g.vocab.comp(CLAIM)
    ? await g.read(
      line`.task&.${CLAIM}.session=${session}&.fields=${CLAIM}.session`,
    )
    : []
  await g.apply([
    {
      entity: { eid: session },
      [WAITS]: null,
      // A start not yet launched is refused by the mark on its session; a
      // native transcript stops at its entry.
      ...row?.native ? {} : { [STOP_ENTRY]: {} },
    },
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session },
      [STOP_ENTRY]: {},
      content: { body: why },
    },
    ...held.map((b) => ({
      entity: b.entity,
      [CLAIM]: null,
      $was: { [CLAIM]: { session: token(session) } },
    })),
    ...more,
  ], { trusted: true })
}

// The knock that asks a project's operator to decide a put-back task again.
let redecide = async (
  g: Graph,
  { session, at, reason }: Wait,
  { row, task }: Work,
): Promise<Bundle[]> => {
  if (!g.vocab.comp('knock')) return []
  let project = String(
    comp(task, 'filed').project ?? (await worksFor(g, row))[0] ?? '',
  )
  if (!project) return []
  let name = human(g.vocab)
  let what = task ? name(task) : name(row ?? { entity: { eid: session } })
  return [{
    entity: { eid: derivedEid(`session put back ${session} ${iso(at)}`) },
    knock: {
      target: await operatorOf(g, project) ?? project,
      about: task?.entity.eid ?? session,
    },
    // The operator's own to decide, never a helper's.
    ...g.vocab.comp('routine') ? { routine: null } : {},
    doc: {
      body: `${what} waited a day for capacity (${reason}) and was put back ` +
        'without running. Start it again if it is still worth doing, ' +
        'reprioritize it, or cancel it.',
    },
  }]
}

/** The queue lane for a graded subscription request. */
export let subscriptionLane = (using: Comp): string =>
  [
    using.grade,
    using.work ?? 'code',
    ...using.realtime === true ? ['realtime'] : [],
  ].join(' ')

/** Mark a wait in the same write as its request, or refresh its place. */
export let roomWait = (
  { lane, urgency, reason, now, at = now }: {
    lane: string
    urgency: number
    reason: string
    now: number
    at?: number
  },
): Comp => ({ at: iso(at), seen: iso(now), lane, urgency, reason })

/** What a run asking for capacity is told: wait this long, for this reason,
 * or it is `over` and must not run. Nothing where it may go. */
export type Told = { over: true } | { over?: false; wait: number; why: string }

/**
 * Ask the queue whether `session` may go. `full` says why there is no room,
 * absent where the caller found some. `first` goes whoever else waits: a turn
 * already under way, or a start its own queue already ordered.
 *
 * ```ts ignore
 * let told = await asking(g, session, { lane: 'strong code', now, full })
 * if (told?.over) return
 * if (told) return await attempt.defer(told.wait, told.why)
 * ```
 */
export let asking = async (
  g: Graph,
  session: Eid,
  o: { lane: string; now: number; full?: string; first?: boolean },
): Promise<Told | undefined> => {
  let { lane, now, full, first } = o
  if (!g.vocab.comp(WAITS)) {
    return full ? { wait: ASK_AGAIN, why: full } : undefined
  }
  let rows = await marked(g)
  let row = rows.find((b) => b.entity.eid == session)
  let mine = row && waitOf(row)
  let others = lineup(rows, now)
    .filter((w) => w.lane == lane && w.session != session)
  if (!mine && !full && (first || !others.length)) return
  let work = (await workOf(g, g.vocab, [session])).get(session)!
  // Words given since are a new decision to run it, so the day counts from
  // them: a session stopped as it waited may be resumed much later.
  let since = Math.max(mine?.at ?? now, givenAt(work.words))
  if (mine && work.urgency != PERSON) {
    let why = await unwanted(g, session, work, mine.at)
    if (why) {
      await end(g, session, work, `Not run: ${why} while this waited.`)
      return { over: true }
    }
    let s = comp(work.row, SESSION)
    if (now - since >= STALE && !s.operator && !s.standing) {
      await end(
        g,
        session,
        work,
        'Put back without running, after a day waiting for capacity.',
        await redecide(g, mine, work),
      )
      return { over: true }
    }
  }
  let self = { session, urgency: work.urgency, at: mine?.at ?? now }
  let ahead = first ? 0 : others.filter((w) => sooner(w, self) < 0).length
  if (!full && !ahead) {
    if (mine) await leave(g, session)
    return
  }
  let why = full ?? 'More urgent work goes first'
  if (
    !mine || mine.reason != why || mine.lane != lane ||
    mine.urgency != work.urgency || now - mine.seen > ASK_AGAIN / 2
  ) {
    await g.apply([{
      entity: { eid: session },
      [WAITS]: roomWait({
        at: self.at,
        now,
        lane,
        urgency: work.urgency,
        reason: why,
      }),
    }], { trusted: true, stamp: false })
  }
  return { wait: full ? ASK_AGAIN : GIVE_WAY, why }
}

/** The queue in words, for `session_list`; empty where nothing waits. */
export let queueLines = async (g: Graph, now: number): Promise<string> => {
  let waits = await queued(g, now)
  if (!waits.length) return ''
  let work = await workOf(g, g.vocab, waits.map((w) => w.session))
  let name = human(g.vocab)
  return [
    `Waiting for capacity (${waits.length}), in the order each kind starts:`,
    ...waits.slice(0, 20).map((w, i) => {
      let { row, task } = work.get(w.session)!
      return `${i + 1}. ${name(row ?? { entity: { eid: w.session } })}` +
        (task ? ` on ${name(task)}` : '') +
        `: ${because(w.urgency)}, needs ${w.lane}, since ${iso(w.at)}. ` +
        w.reason
    }),
  ].join('\n')
}
