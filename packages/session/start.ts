// A person's comment on an open task no live session holds starts a session
// on it, with the comment as its first input.
//
// Whether a start is owed is settled in the comment's own commit, by the
// match the vocabulary declares for `session_start`: a person's comment not
// yet said to anyone, on a task that is open, not blocked, and unclaimed or
// claimed by a session that has ended. An agent's comment owes none, and
// neither does a comment committed before this effect was declared: nothing
// looks back for one.
//
// The run is the start every door makes (./assign.ts): the session, an entry
// that asks its model for a turn and the claim on the task, in one batch, here
// with the mark that the comment was said (./listen.ts `marking`). It is
// guarded by what the commit saw, so it lands whole or not at all: a comment
// someone heard meanwhile, or a task that was closed, blocked or taken, starts
// nothing. From that batch on the task is held, so his next comment reaches
// this session (`hear`) and owes no second start. The commit owes that too, as
// `session_comment`, so a host that runs no bus (./bus.ts) delivers it; where
// one runs, whichever comes first says it, once.
//
// At most `limit` sessions started this way are at work at once. A start past
// that keeps its run and waits in the pool (@yaks/effects `Attempt.defer`),
// asking again every `wait` ms; its comment stays unsaid meanwhile, and
// nobody else hears it (./listen.ts `taken`). One process decides one start
// at a time, so two comments arriving together cannot both take the last
// place; two workers could, by one.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { guarded, Stale, token } from '@yaks/graph/guard'
import { derivedEid } from '@yaks/graph/identity'
import type { Handlers } from '@yaks/effects'
import { human } from '@yaks/id'
import { called } from '@yaks/id/graph'
import { drawn, eids as mentioned } from '@yaks/markdown/structural'
import { safe } from '@yaks/text'
import { effectsIn } from '@yaks/vocab'
import { absent, and, eq, fields, present } from '@yaks/query'
import { assign } from './assign.ts'
import { Bounced } from './bounce.ts'
import { input } from './bus.ts'
import { CLAIM, SESSION } from './comp.ts'
import { taskSession } from './intake.ts'
import { atWork, deliver, marking, said, words } from './listen.ts'
import { planWaits } from './plan-wait.ts'
import { entryStatus } from './reach.ts'
import type { Beside } from './recall.ts'
import { underway } from './task-session.ts'

let str = (v: unknown): string => typeof v == 'string' ? v : ''
let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

/** What a host opens a session on a piece of work with. */
export type Opening = {
  /** the persona the session wears, where the work's project has one */
  persona?: Eid
  /** the model its first input asks: `using{provider, model}` */
  using: Comp
  /** what the host keeps on the session beside these, such as whom it works
   * for */
  session?: Record<string, Comp | null>
  /** what the host keeps on its first input */
  entry?: Partial<Bundle>
}

/** How a comment is taken in by a session already there. */
export type Admitted = {
  /** what the host keeps on the input that says it */
  entry?: Partial<Bundle>
  /** rows written with it */
  beside?: Bundle[]
}

/** How sessions are started on comments. */
export type Starting = {
  /** what this host opens a session on a task with, for the comment that
   * starts it; nothing where its writer may start none here */
  opening: (
    task: Eid,
    comment: Bundle,
  ) => Opening | undefined | Promise<Opening | undefined>
  /** how a session already there takes the comment in; nothing where it may
   * not. For a knock it is given the comment or mark told of, wearing the
   * `knock`. A host that gives none lets every session hear. */
  admits?: (
    session: Eid,
    comment: Bundle,
  ) => Admitted | undefined | Promise<Admitted | undefined>
  /** whether a session no runner here takes up hears all the same, since the
   * host carries what is written in its transcript to where it runs. A host
   * that gives none has no such session. */
  away?: (session: Eid) => boolean | Promise<boolean>
  /** the most sessions started on comments at work at once (default 2) */
  limit?: number
  /** how long a start past the limit waits before it asks again, in
   * milliseconds (default ten seconds) */
  wait?: number
  /** sets under a comment its person wrote what they said before
   * (./recall.ts) */
  beside?: Beside
}

/** The sessions started on a comment that are at work now, mid-turn. */
export let busy = async (
  g: Pick<Graph, 'read'>,
): Promise<Eid[]> =>
  atWork(
    g,
    (await g.read(and(
      present(`${SESSION}.source.comment`),
      absent(`${SESSION}.ended`),
      fields('entity.eid'),
    ))).map((b) => b.entity.eid),
  )

// Whether a session has its `ended` mark, read alone: the rest of `session`
// is derived from its whole log.
let over = async (g: Pick<Graph, 'read'>, session: Eid): Promise<boolean> =>
  comp(
    (await g.read(
      and(eq('entity.eid', session), fields(`${SESSION}.ended`)),
    ))[0],
    SESSION,
  ).ended == true

// The comment as the line its session reads (./listen.ts `said`).
let lineOf = async (
  g: Graph,
  item: Bundle,
  beside: Beside,
): Promise<string> => {
  let on = str(comp(item, 'comment').target) || str(comp(item, 'knock').target)
  let by = str(comp(item, 'created').by)
  let names = new Map([on, by].filter(Boolean).map((eid) => [eid, eid]))
  for (let b of await g.get([...names.keys()])) {
    names.set(b.entity.eid, human(g.vocab)(b))
  }
  // The words say the id a person knows, which the store keeps as its eid.
  let ids = await called(g, mentioned(words(item)))
  let id = (eid: string) => ids.get(eid)
  let [{ line }] = await beside([{
    item,
    // A knock is told to the one session it is at, so its words say it all:
    // its own id and that session's only send the reader to look them up.
    line: item.knock && !item.comment ? safe(drawn(words(item), id)) : said(
      g.vocab,
      item,
      (eid) => names.get(eid) ?? eid,
      undefined,
      by,
      id,
    ),
  }])
  return line
}

let asIs: Beside = (owed) => Promise.resolve(owed)

// Whose act or words an item tells, as the row a host admits them by: a
// comment is its own, a knock about a comment is that comment, and any other
// knock is by whoever it says acted (`from`, `via`).
let toldOf = async (g: Graph, item: Bundle): Promise<Bundle> => {
  let { about, from, via } = comp(item, 'knock')
  if (item.comment || !about) return item
  let [row] = await g.get([str(about)])
  if (row?.comment) return { ...row, knock: item.knock }
  return from || via
    ? {
      ...item,
      created: { ...from ? { by: from } : {}, ...via ? { via } : {} },
    }
    : item
}

// Whether a session here takes an input now: a native transcript that is not
// over or stopped, nor waiting on its plan, or one the host carries words to
// (`away`). An outside process hears through its own listener.
let hears = async (
  g: Graph,
  session: Eid,
  deaf: string[],
  away?: Starting['away'],
) => {
  let [row] = await g.get(
    [session],
    ['native', 'process'].filter((c) => g.vocab.comp(c)),
  )
  return (!!row?.native && !row.process || !!await away?.(session)) &&
    !await over(g, session) &&
    !deaf.includes(await entryStatus(g, session)) &&
    !(await planWaits(g, [session])).has(session)
}

/** Say a knock at a native session to it, as its next input, once: for a host
 * that runs no session bus. What is said to a session by name reaches one whose
 * last turn failed too, as the bus has it. Answers whether it did. */
export let hearKnock = async (
  g: Graph,
  knock: Eid,
  options: Pick<Starting, 'admits' | 'away' | 'beside'> = {},
): Promise<boolean> => {
  let [item] = await g.get([knock])
  let to = str(comp(item, 'knock').target)
  if (!item || item.notified || !to) return false
  if (!await hears(g, to, ['stopped'], options.away)) return false
  return tell(g, to, item, options)
}

// Give `session` the comment as its next input, with `rows` in the same
// write. False where the host does not admit it, or the comment was said or
// the rows' guards moved meanwhile.
let tell = async (
  g: Graph,
  session: Eid,
  item: Bundle,
  { admits, beside = asIs }: Pick<Starting, 'admits' | 'beside'>,
  rows: Bundle[] = [],
): Promise<boolean> => {
  let admitted = admits ? await admits(session, await toldOf(g, item)) : {}
  if (!admitted) return false
  let line = await lineOf(g, item, beside)
  return deliver(g, null, item, [
    { ...input(session, item.entity.eid, line), ...admitted.entry },
    { entity: { eid: session }, $was: { [SESSION]: { ended: null } } },
    ...admitted.beside ?? [],
    ...rows,
  ])
}

/** Give a comment to the session holding what it is on, as its next input: a
 * native one, or one the host carries words to (`away`). Answers whether it
 * did: not where the comment was said already, or the holder is over, failed,
 * stopped, waiting on its plan, or an outside process, which hears through its
 * own listener. */
export let hear = async (
  g: Graph,
  comment: Eid,
  options: Pick<Starting, 'admits' | 'away' | 'beside'> = {},
): Promise<boolean> => {
  let [item] = await g.get([comment])
  let on = str(comp(item, 'comment').target)
  let [target] = on ? await g.get([on], [CLAIM]) : []
  let held = str(comp(target, CLAIM).session)
  if (!item || item.notified || !held) return false
  let via = str(comp(item, 'created').via)
  if (via == held) return false
  // Where the graph knocks, a comment written through a session knocks the
  // holder already (./watch.ts `knocks`).
  if (
    via && g.vocab.comp('knock') &&
    (await g.get([via], [SESSION]))[0]?.[SESSION]
  ) return false
  if (!await hears(g, held, ['failed', 'stopped'], options.away)) return false
  return tell(g, held, item, options, [{
    entity: { eid: on },
    $was: { [CLAIM]: { session: token(held) } },
  }])
}

/** Start a session on the task `comment` is on, as its holder, with the
 * comment as its first input; one started for the task and still at work hears
 * it instead. Answers the session, or nothing where the
 * comment or its task has moved since the commit that owed the start. */
export let start = async (
  g: Graph,
  comment: Eid,
  opening: Starting['opening'],
  beside: Beside = asIs,
  admits?: Starting['admits'],
): Promise<Eid | undefined> => {
  let [item] = await g.get([comment])
  let on = str(comp(item, 'comment').target)
  let [task] = on ? await g.get([on]) : []
  if (!item || !task) return
  // A live holder hears the comment itself. A lock is
  // released before another session takes it (./lease.ts), and one a session
  // that is over still holds goes with that session anyway.
  let held = str(comp(task, CLAIM).session)
  if (held) {
    if (!await over(g, held)) {
      await hear(g, comment, { admits, beside })
      return
    }
    let free = {
      entity: { eid: on },
      [CLAIM]: null,
      $was: { [CLAIM]: { session: token(held) } },
    }
    if (!await guarded(g, [free], { trusted: true })) return
  }
  // A session started for the task and still at work hears the comment, and
  // holds the task again: a second one would work beside it.
  let live = await underway(g, on)
  if (live) {
    let heard = await tell(g, live, item, { admits, beside }, [{
      entity: { eid: on },
      [CLAIM]: { session: live },
      $was: { [CLAIM]: { session: token(null) } },
    }])
    return heard ? live : undefined
  }
  // A conversation the task keeps (`contains`) carries on with the comment.
  // It never claimed the task, so it doesn't now.
  let kept = g.vocab.comp('contains') && g.vocab.comp('edge')
    ? await taskSession(g, on)
    : undefined
  if (kept && !await over(g, kept)) {
    return await tell(g, kept, item, { admits, beside }) ? kept : undefined
  }
  let opened = await opening(on, item)
  if (!opened) return
  let { persona, using } = opened
  let session = derivedEid(`session start ${comment}`)
  let id = human(g.vocab)(task)
  let { entity, content, ...first } = input(
    session,
    comment,
    `${await lineOf(g, item, beside)}\n\nNo session held ${id}, so this one ` +
      `was started on it and holds it now. Reply first with a comment on ` +
      `${id}, so its writer sees it was picked up, then do what the comment ` +
      'asks.',
  )
  let project = str(comp(task, 'filed').project)
  let unmarked = ['completed', 'cancelled'].filter((c) => g.vocab.comp(c))
  try {
    await assign(g, {
      session,
      input: entity.eid,
      task,
      opens: str((content as Comp).body),
      choose: () => ({
        using,
        session: {
          [SESSION]: {
            id: session.slice(0, 8),
            operator: false,
            source: comment,
            ...persona ? { persona } : {},
          },
          native: {},
          ...opened.session,
          ...project ? { filed: { project } } : {},
        },
        input: { ...first, ...opened.entry },
        rows: [
          ...marking({ item }),
          {
            entity: { eid: on },
            $was: {
              [CLAIM]: { session: token(null) },
              ...Object.fromEntries(
                unmarked.map((c) => [c, { at: token(null) }]),
              ),
              ...g.vocab.comp('blocked')
                ? { blocked: { since: token(null) } }
                : {},
            },
          },
        ],
      }),
    })
  } catch (error) {
    // A session began work on the task meanwhile, without its claim: read
    // again, it hears the comment.
    if (error instanceof Bounced) {
      return await start(g, comment, opening, beside, admits)
    }
    if (!(error instanceof Stale)) throw error
    return
  }
  return session
}

// One decision at a time, so two starts cannot both see the last free place.
let serially = () => {
  let line: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    let run = line.then(job)
    line = run.catch(() => {})
    return run
  }
}

/**
 * The `session_start`, `session_comment` and `session_knock` handlers, for a
 * host that can open a session: only the ones the vocabulary declares. Where
 * the host has a `bus`, `session_knock` leaves the knock to it.
 *
 * ```ts
 * import { starting } from '@yaks/session'
 *
 * // fx.handle(starting(graph, { opening: (task) => ({ using }) }))
 * ```
 */
export let starting = (
  g: Graph,
  options: Starting,
  bus = true,
): Handlers => {
  let declared = new Set(effectsIn(g.vocab.docs).map((e) => e.name))
  let { limit = 2, wait = 10_000 } = options
  let serial = serially()
  let handlers: Handlers = {
    // A bus says knocks together, once a quiet window closes. A run owed there
    // is settled with nothing to do: a store owes a worker's runs whether or
    // not its host has a bus, and one nobody handles would wait for ever.
    session_knock: async (e) => {
      if (!bus) await hearKnock(g, e.entity.eid, options)
    },
    session_comment: async (e) => {
      await hear(g, e.entity.eid, options)
    },
    session_start: (e, _tx, _write, attempt) =>
      serial(async () => {
        if ((await busy(g)).length < limit) {
          await start(
            g,
            e.entity.eid,
            options.opening,
            options.beside,
            options.admits,
          )
        } else if (attempt?.defer) await attempt.defer(wait)
        else {
          throw new Error(
            `session_start: ${limit} sessions started on comments are at ` +
              'work, and this host keeps no pool for the next to wait in',
          )
        }
      }),
  }
  return Object.fromEntries(
    Object.entries(handlers).filter(([name]) => declared.has(name)),
  )
}
