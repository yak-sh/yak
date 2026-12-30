// A project's helper: the run that takes what waits for its operator, so the
// operator's own session, with its whole context, is not woken for it.
//
// ./routine.ts marks a knock `routine{project}` in the write that leaves it.
// `session_help` runs after that commit and starts the helper: one session
// wearing the project's `helper{persona}`, marked `helping{project}`, whose
// first input is every routine knock waiting, each said whole as a listener
// would say it and marked `notified` in the same write. That input carries
// `using`, so the run is started the way any is: by whatever answers a
// `using` (@yaks/spawn for a command-line provider).
//
// A helper takes everything waiting, so a storm of bugs is one helper's
// batch. Knocks that come while one works wait for its `exit`, which asks
// again, and the helper is over from then on, so nothing it was told of wakes
// it again. A letter has somebody waiting on its answer, so it never waits
// behind unrelated work if a helper slot is free. Letters about one task
// follow the helper or lander already working on it.
//
// Only a hand-up reaches the operator: a knock written through a helper,
// which ./routine.ts leaves unmarked. The helper writes its own with
// `session_handup` ({@link handed}), and so does a session opened on a topic,
// which is no helper and has no other way to reach another session.
//
// A helper that does not finish gives back what it took: one that ended
// badly (refused before its first turn, say), and one the next routine item
// stops because it said nothing for {@link QUIET} or was still going after
// {@link LIMIT}. So does one that finds no plan with room for its first turn,
// at once, and one that waited {@link ROOM} between turns or behind more urgent
// work. What queued behind it goes back too, since a new helper would wait on
// the same plans. An item's own run of `session_help` stays owed, looking again
// every {@link QUIET}, until its helper is over, so none of this needs another
// knock to arrive. A run that has said its last words can linger for good on a
// background command it started, and everything behind it would wait. Each
// item it took loses `routine` and `notified`, so the operator's session hears
// it whole, as it would with no helper, and one hand-up says why.
//
// A run's ending and a task's mark are not routine to the session that
// started the run or watches the task, only their reading is. When a helper
// exits, each task it took one for reaches that session as one line: the
// task, its verdict as the helper leaves it (done, cancelled, stopped for a
// run somebody asked to stop, waiting on budget for one its plan's limit cut
// off, ended early for one that otherwise did not end
// cleanly, or not ready), and the report's id.
//
// The helpers' trail is `.helping.project=<project>`: each session, with what
// it wrote under `.created.via=<session>` and the knocks it took under
// `.notified.via=<session>`.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { mint } from '@yaks/graph'
import { filing, mailTasks, said as markSaid, send } from './help-mail.ts'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { signed } from '@yaks/graph/provenance'
import { human } from '@yaks/id'
import {
  absent,
  and,
  eq,
  every,
  fields,
  line,
  parse,
  present,
} from '@yaks/query'
import { SESSION } from './comp.ts'
import { ended as over, type Owed, owing, worksFor } from './listen.ts'
import { HELPER, HELPING, ROUTINE } from './routine.ts'
import { operatorOf } from './watch.ts'
import { STOP_ENTRY } from './native.ts'
import { cleanEnd } from './wake.ts'
import { planWaits } from './plan-wait.ts'
import { OUTRANKED, WAITS } from './waits.ts'
import { settled, statusOf } from '@yaks/task'

type G = Pick<Graph, 'vocab' | 'read' | 'get' | 'apply'>

/** How long a helper may go on before the next routine item stops it and
 * starts another (ms). */
export let LIMIT = 30 * 60_000

/** How long a helper may say nothing, its transcript gaining no entry, before
 * the next routine item stops it and starts another (ms). */
export let QUIET = 5 * 60_000

/** The most helpers of one project at work at once, all but the first of them
 * on letters. */
export let MOST = 4

/** How long a helper that has begun, or that gives way to more urgent work, may
 * wait for an account with room before what it took, and what waits behind it,
 * goes back to the operator (ms). One no plan has room to begin waits for
 * nothing. */
export let ROOM = 30 * 60_000

/** What a test holds still, the clock, {@link LIMIT} and {@link QUIET}, and
 * how the caller's run asks to look again after a delay (@yaks/effects
 * `Attempt.defer`). */
export type Opts = {
  now?: () => number
  limit?: number
  quiet?: number
  later?: (ms: number, why: string) => Promise<void>
}

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''
let s = (n: number) => n == 1 ? '' : 's'
let unique = (ids: string[]): Eid[] => [...new Set(ids.filter(Boolean))]

// A turn the model or a tool owes an answer: a helper not yet launched.
let WORKING = ['pending', 'running']

/** The routine knocks and letters waiting for a project's helper. */
export let waiting = (g: G, project: Eid): Promise<Bundle[]> =>
  Promise.resolve(g.read(and(
    eq(`${ROUTINE}.project`, project),
    absent('notified'),
    every(),
  )))

// Who hears a project's hand-up: its operator while one can hear, else the
// project, where it waits for the next session a person opens.
let hears = async (g: G, project: Eid): Promise<Eid> =>
  await operatorOf(g, project) ?? project

/** The knock `session` hands up with: one line at the operator of the project
 * it works for (a helper's `helping.project`, else the home of the persona it
 * wears), led by the id of the entity it concerns. The door writes it through
 * that session, which is what makes it a hand-up for a helper and for a
 * session opened on a topic (./routine.ts). None where the session works for
 * no project. */
export let handed = async (
  g: G,
  session: Eid,
  about: Eid,
  line: string,
): Promise<Bundle | undefined> => {
  let [from] = await g.get([session], [HELPING, SESSION])
  let project = str(comp(from, HELPING).project) ||
    (await worksFor(g, from))[0]
  if (!project) return
  let [concerns] = await g.get([about])
  return {
    entity: { eid: '$knock' },
    knock: { target: await hears(g, project), about },
    doc: { body: `${human(g.vocab)(concerns)}: ${line.trim()}` },
  }
}

// A knock at the operator written through `helper`, which makes it a hand-up
// (./routine.ts). Named for what it tells, so a run again tells it once.
let handUp = async (
  g: G,
  helper: Bundle,
  key: string,
  body: string,
  to?: Eid,
) => {
  to ??= await hears(g, str(comp(helper, HELPING).project))
  try {
    await g.apply(
      signed([{
        entity: {
          eid: derivedEid(`session help ${key} ${helper.entity.eid}`),
        },
        knock: { target: to },
        doc: { body },
        $was: { knock: { target: null } },
      }], { via: helper.entity.eid }),
      { trusted: true },
    )
  } catch (error) {
    if (!(error instanceof Stale)) throw error
  }
}

// The task each item concerns, where one does: the task a knock is about or
// a run's report comments on, else the one an `about` edge files about it
// (a letter's, @yaks/mail).
let concerns = async (g: G, held: Bundle[]): Promise<Map<Eid, Bundle>> => {
  if (!g.vocab.comp('task')) return new Map()
  let named = (b: Bundle) =>
    str(comp(b, 'knock').about) || str(comp(b, 'comment').target)
  let edges = g.vocab.comp('about') && held.length
    ? await g.read(
      line`.about&.edge.to=${held.map((b) => b.entity.eid)}&?edge`,
    )
    : []
  let filed = new Map(
    edges.map((e) => [str(comp(e, 'edge').to), str(comp(e, 'edge').from)]),
  )
  let of = (b: Bundle) => named(b) || filed.get(b.entity.eid) || ''
  let ids = unique(held.map(of))
  let tasks = new Map(
    (ids.length ? await g.get(ids, ['task']) : [])
      .filter((t) => t.task).map((t) => [t.entity.eid, t]),
  )
  return new Map(
    held.filter((b) => tasks.has(of(b)))
      .map((b) => [b.entity.eid, tasks.get(of(b))!]),
  )
}

// Give back to the operator every item a helper took: each loses `routine`
// and the helper's `notified`, so it is said whole to whoever it was addressed
// to, as it would be with no helper. Says what went back, as the ids a reader
// looks them up by, each with the task it concerns.
let giveBack = async (g: G, helper: Eid): Promise<string> => {
  let held = await g.read(and(
    present(ROUTINE),
    eq('notified.via', helper),
    every(),
  ))
  if (!held.length) return 'had taken nothing'
  let name = human(g.vocab)
  let tasks = await concerns(g, held)
  await g.apply(
    held.map((b) => ({
      entity: { eid: b.entity.eid },
      [ROUTINE]: null,
      notified: null,
    })),
    { trusted: true },
  )
  let said = (b: Bundle) => {
    let task = tasks.get(b.entity.eid)
    return name(b) + (task ? ` (${name(task)})` : '')
  }
  return `gave back ${held.length} item${s(held.length)}: ` +
    held.map(said).join(', ')
}

// The helpers of a project that are not over: no `exit`, nobody asked to
// stop, not `session.ended`, and a process running or a first turn still
// owed. A native helper ends with `session.ended` and never an `exit`, so
// without that test every helper the project ever had is read and its
// status computed from its transcript.
let going = async (g: G, project: Eid): Promise<Bundle[]> => {
  let has = (name: string) => !!g.vocab.comp(name)
  let rows = await g.read(and(
    eq(`${HELPING}.project`, project),
    ...['exit', 'stop'].filter(has).map((name) => absent(name)),
    absent(`${SESSION}.ended`),
    fields(
      `${HELPING}.project`,
      'created.at',
      `${SESSION}.status`,
      ...has('process') ? ['process.pid'] : [],
      ...has(WAITS) ? [`${WAITS}.reason`] : [],
    ),
  ))
  return rows.filter((b) =>
    b.process || WORKING.includes(str(comp(b, SESSION).status))
  )
}

// A transcript's newest entry.
let newest = async (g: G, session: Eid): Promise<Bundle | undefined> =>
  (await g.read(line`.entry.session=${session}&.order=-entry.seq&.limit=1&*`))[
    0
  ]

let fold = (text: string, max: number): string => {
  let line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max)}…` : line
}

// How long a helper has worked by `now` (ms), from its first ask: the time
// each later ask came after the entry before it is a wait for an account with
// room, not work. Nothing where it was never asked.
let worked = async (
  g: G,
  session: Eid,
  now: number,
): Promise<number | undefined> => {
  let entries = await g.read(
    line`.entry.session=${session}&.order=entry.seq&?ask&?created`,
  )
  let first = entries.findIndex((b) => b.ask)
  if (first < 0) return
  let at = (b: Bundle) => Date.parse(str(comp(b, 'created').at))
  let ran = entries.slice(first)
  return ran.reduce(
    (ms, b, i) => i && b.ask ? ms - (at(b) - at(ran[i - 1])) : ms,
    now - at(ran[0]),
  )
}

// Give what waits for a project's helper to its operator.
let release = (g: G, items: Bundle[]) =>
  g.apply(
    items.map((b) => ({ entity: { eid: b.entity.eid }, [ROUTINE]: null })),
    { trusted: true },
  )

// How many helpers are at work for the project. One owed a turn nothing has
// begun waits for an account with room (./react.ts `ROOM_WAIT`). Between turns
// it is partway through what it took, so it keeps that for up to `ROOM`. One
// that waited that long, found no room for its first turn, said nothing for
// `quiet`, or has worked past the limit, is asked to stop and handed up with
// its last words, and does not count: what waits behind it would otherwise wait
// for good.
let atWork = async (g: G, project: Eid, o: Opts): Promise<number> => {
  let now = (o.now ?? Date.now)()
  let limit = o.limit ?? LIMIT, quiet = o.quiet ?? QUIET
  let since = (b: Bundle | undefined) =>
    now - Date.parse(str(comp(b, 'created').at))
  let min = (ms: number) => Math.round(ms / 60_000)
  let busy = 0
  for (let b of await going(g, project)) {
    let waits = !b.process && comp(b, SESSION).status == 'pending'
    let ms = await worked(g, b.entity.eid, now)
    let reason = str(comp(b, WAITS).reason)
    let full = waits && ms == null && !!reason && reason != OUTRANKED
    let last = waits || ms != null ? await newest(g, b.entity.eid) : undefined
    let over = !waits && ms != null && ms >= limit
    if (
      waits
        ? !full && !(since(last) >= ROOM)
        : ms == null || !over && since(last) < quiet
    ) {
      busy++
      continue
    }
    // Given back first: its ending then has nothing of theirs to tell.
    let gave = await giveBack(g, b.entity.eid)
    // Nothing is left to start another on, a letter included, and it would wait
    // on the same plans.
    if (waits) {
      await release(g, await waiting(g, project))
      busy = Infinity
    }
    // The mark stops a process; the entry stops a native transcript, whose
    // next step would otherwise go on with the items given back.
    await g.apply([
      { entity: { eid: b.entity.eid }, stop: {} },
      ...b.process ? [] : [{
        entity: { eid: mint() },
        entry: { session: b.entity.eid },
        [STOP_ENTRY]: {},
      }],
    ])
    let words = last?.output ? fold(str(comp(last, 'content').body), 200) : ''
    await handUp(
      g,
      b,
      'overdue',
      `helper ${human(g.vocab)(b)} ` +
        (full
          ? 'found no plan with room'
          : waits
          ? `waited ${min(ROOM)} min for a plan with room`
          : over
          ? `was still going after ${min(limit)} min`
          : `said nothing for ${min(quiet)} min`) +
        ` and was stopped, and ${gave}` +
        (words ? `. Its last words: ${words}` : ''),
    )
  }
  return busy
}

// What a helper is told: whose place it takes, how to hand up, and each
// waiting knock whole. How each kind is handled is its persona's to say.
let brief = (g: G, home: Bundle, owed: Owed[]): string => {
  let name = human(g.vocab)
  let project = [name(home), str(comp(home, 'doc').title)].filter(Boolean)
    .join(' ')
  return [
    `You are the helper of ${project}'s operator. ${owed.length} ` +
    `item${s(owed.length)} arrived for the operator and ${
      owed.length == 1 ? 'is' : 'are'
    } yours to handle. Record your work in the graph and keep the named actor ` +
    "when passing on a decision. Hand up only what needs the operator's judgment or a " +
    'person, as one short line about the entity it concerns, with ' +
    '`session_handup`. When handing up a scheduled wake, carry forward its ' +
    'firing date and the conditions in its note.',
    ...owed.map((o) => o.line),
  ].join('\n\n')
}

let open = (
  g: G,
  home: Bundle,
  { persona, using }: { persona: string; using: Comp },
  owed: Owed[],
): Bundle[] => {
  let session = mint()
  let by = persona ? { by: persona } : {}
  return [
    {
      entity: { eid: session },
      [SESSION]: { operator: false, ...persona ? { persona } : {} },
      [HELPING]: { project: home.entity.eid },
      ...g.vocab.comp('native') ? { native: {} } : {},
      $actor: by,
    },
    {
      entity: { eid: mint() },
      entry: { session },
      content: { body: brief(g, home, owed) },
      using,
      $actor: by,
    },
    ...owed.flatMap(({ item, same }) => [
      markSaid(item, session, persona),
      ...same.map((b) => markSaid(b, session, persona, false)),
    ]),
  ]
}

/** Route filed letters by task before starting a general helper. An existing
 * recipient gets its follow-ups even when all helper slots are occupied. */
export let take = async (g: G, project: Eid, o: Opts = {}): Promise<void> => {
  let knocks = await waiting(g, project)
  if (!knocks.length) return
  let [home] = await g.get([project])
  let { persona, grade, provider, model, effort } = comp(home, HELPER)
  let using = grade
    ? { grade, work: 'code' }
    : provider
    ? { provider, ...model ? { model } : {} }
    : undefined
  if (!using) {
    await release(g, knocks)
    return
  }
  let selection = {
    persona: str(persona),
    using: { ...using, ...effort ? { effort } : {} },
  }
  let busy = await atWork(g, project, o)
  let mail = knocks.filter((b) => b.mail).map((b) => b.entity.eid)
  let pending = await filing(g, mail)
  let tasks = g.vocab.comp('about') && g.vocab.comp('task')
    ? await mailTasks(g, mail)
    : new Map<Eid, Eid>()
  let byTask = new Map<Eid, Bundle[]>()
  let loose = knocks.filter((b) => {
    let id = b.entity.eid, task = tasks.get(id)
    if (!task) return !pending.has(id)
    let items = byTask.get(task) ?? []
    items.push(b)
    byTask.set(task, items)
    return false
  })
  for (let [task, items] of byTask) {
    if (
      await send(
        g,
        project,
        task,
        await owing(g, items),
        busy < MOST ? (due) => open(g, home, selection, due) : undefined,
      )
    ) busy++
  }
  let batch = busy ? (busy < MOST ? loose.filter((b) => b.mail) : []) : loose
  if (!batch.length) return
  try {
    await g.apply(open(g, home, selection, await owing(g, batch)), {
      trusted: true,
    })
  } catch (error) {
    // Another worker took one of these first; its exit asks for the rest.
    if (!(error instanceof Stale)) throw error
  }
}

// A helper that ended any way but cleanly, when nobody asked it to stop,
// gives back what it had taken, and a hand-up says how it ended: its last
// words where it said any, such as the refusal that kept it from starting.
let ended = async (g: G, helper: Bundle): Promise<void> => {
  let code = comp(helper, 'exit').code
  if (code === 0 || helper.stop) return
  // A native helper has no exit: its transcript's status says how it ended.
  let status = str(comp(helper, SESSION).status)
  if (!helper.exit && status == 'settled') return
  let last = await newest(g, helper.entity.eid)
  let words = last?.output || last?.refusal
    ? fold(str(comp(last, 'content').body), 200)
    : ''
  let how = !helper.exit
    ? status
    : code == null
    ? 'ended with no exit code'
    : `exited ${code}`
  await handUp(
    g,
    helper,
    'ended',
    `helper ${human(g.vocab)(helper)} ${how}` +
      (words ? ` (${words.replace(/\.$/, '')})` : '') + ', and ' +
      await giveBack(g, helper.entity.eid),
  )
}

// A helper whose work is done is over at once, not after the quiet that ends
// a session with no process to ask about (./ended.ts): until then it watches
// every task it was told of or spoke of, and each change to one would knock it
// awake to check work its operator hears of anyway (./watch.ts `targets`).
// An observation, as ./ended.ts writes it, so `updated` stays as it was.
let rest = (g: G, helper: Eid, exited: boolean) =>
  g.apply([{ entity: { eid: helper }, [SESSION]: { ended: true } }], {
    trusted: true,
    stamp: false,
    // As data, so a runner over its store's door can send it.
    ...exited ? {} : {
      below: {
        query: parse(
          String(
            line`.entity.eid=${helper}&.session.status!=settled,failed,stopped`,
          ),
        ),
        count: 1,
      },
    },
  })

// Where a taken item's line goes: the session it knocked while that can still
// hear, else the operator.
let hearer = async (g: G, item: Bundle): Promise<Eid | undefined> => {
  let to = str(comp(item, 'knock').target)
  let [row] = to ? await g.get([to], [SESSION]) : []
  return row?.[SESSION] && !(await over(g, [row])).has(to) ? to : undefined
}

// The verdict on a task as a helper leaves it: settled; for a run somebody
// asked to stop, stopped; for one its plan's limit left waiting on budget,
// until when; for one that did not end cleanly otherwise, ended early; and
// otherwise not ready.
let verdict = (
  status: string | null,
  run?: Bundle,
  waits?: string,
): string => {
  if (status == 'done' || status == 'cancelled') return status
  if (run?.[STOP_ENTRY]) return 'stopped'
  if (waits) return `waits on budget until ${waits}`
  return run && !cleanEnd(run) ? 'ended early' : 'not ready'
}

// Each task a helper took a run's ending (its report, a comment on the task)
// or a mark for, as one line to whoever it knocked. A comment anyone else
// wrote stays the helper's.
let verdicts = async (g: G, helper: Bundle): Promise<void> => {
  let has = (name: string) => !!g.vocab.comp(name)
  if (!has('task')) return
  let held = await g.read(and(
    present(ROUTINE),
    present('knock'),
    eq('notified.via', helper.entity.eid),
    every(),
  ))
  let ran = (b: Bundle) => b.comment ? str(comp(b, 'comment').target) : ''
  let marked = (b: Bundle) => b.comment ? '' : str(comp(b, 'knock').about)
  let about = unique(held.map((b) => ran(b) || marked(b)))
  if (!about.length) return
  let tasks = new Map(
    (await g.get(about)).filter((b) => b.task).map((b) => [b.entity.eid, b]),
  )
  let name = human(g.vocab)
  let seen = new Set<Eid>()
  // A run's report first: where a run and a mark tell of one task, the line
  // names the report.
  for (let item of [...held.filter(ran), ...held.filter((b) => !ran(b))]) {
    let report = ran(item)
    let task = tasks.get(report || marked(item))
    if (!task || seen.has(task.entity.eid)) continue
    let via = report ? str(comp(item, 'created').via) : ''
    let [run] = via
      ? await g.get([via], ['process', 'exit', STOP_ENTRY].filter(has))
      : []
    let status = statusOf(g.vocab, task)
    if (report ? !run?.process || !run.exit : !settled(status)) continue
    seen.add(task.entity.eid)
    let waits = run && (await planWaits(g, [via])).get(via)
    let title = fold(str(comp(task, 'doc').title), 80)
    await handUp(
      g,
      helper,
      `told ${task.entity.eid}`,
      `${name(task)} ${verdict(status, run, waits)}` +
        (title ? `: ${title}` : '') +
        (report ? ` (report ${name(item)})` : ''),
      await hearer(g, item),
    )
  }
}

// Whether a routine item still waits for a helper, or for the one that took it
// to be over.
let unhandled = async (g: G, eid: Eid): Promise<boolean> => {
  let [item] = await g.get([eid], [ROUTINE, 'notified'])
  if (!item?.[ROUTINE]) return false
  let via = str(comp(item, 'notified').via)
  if (!item.notified) return true
  let [helper] = via
    ? await g.get(
      [via],
      [HELPING, SESSION, 'exit', 'stop'].filter((name) => !!g.vocab.comp(name)),
    )
    : []
  return !!helper?.[HELPING] && !helper.exit && !helper.stop &&
    comp(helper, SESSION).ended != true
}

/** The code behind `session_help`, for the entity a commit moved: a routine
 * knock, a helper that exited, whose native transcript ended (./run.ts tells
 * that) or that began to wait for room, or a project whose `helper` went. */
export let help = async (g: G, eid: Eid, o: Opts = {}): Promise<void> => {
  let has = (name: string) => !!g.vocab.comp(name)
  let [row] = await g.get(
    [eid],
    [ROUTINE, HELPING, 'project', 'exit', 'stop', 'native', 'about', 'edge']
      .filter(has),
  )
  if (row?.about) {
    let letter = str(comp(row, 'edge').to)
    if (letter) return help(g, letter, { ...o, later: undefined })
    return
  }
  if (!row) return
  // A native helper's status is computed from its transcript, which a get
  // does not read.
  if (row[HELPING] && row.native) {
    let [read] = await g.read(line`.entity.eid=${eid}&.fields=session.status`)
    row = { ...row, [SESSION]: comp(read, SESSION) }
  }
  let finished = row.native &&
    ['settled', 'failed', 'stopped'].includes(str(comp(row, SESSION).status))
  if (row[HELPING] && (row.exit || finished)) {
    if ((await rest(g, eid, !!row.exit)).length) {
      await ended(g, row)
      await verdicts(g, row)
    }
  }
  let project = str(comp(row, ROUTINE).project) ||
    str(comp(row, HELPING).project) || (row.project ? eid : '')
  if (!project) return
  // One that found no room gives back what it took even with nothing queued.
  if (row[HELPING] && !row.exit && !finished) await atWork(g, project, o)
  await take(g, project, o)
  if (row[ROUTINE] && o.later && await unhandled(g, eid)) {
    await o.later(o.quiet ?? QUIET, 'A helper has not finished with this')
  }
}
