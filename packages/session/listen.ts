// What a session hears about its work, one line at a time: a comment on an
// entity it created or holds a lock on, a knock at it or at that entity, a letter
// delivered to it, a letter answering one it wrote. `yak session listen` is
// the command a harness runs under a monitor — Claude Code's Monitor tool reads
// each line a command prints as one event — so a running agent learns about its
// work while it works. With `once` it ends once it has said something, for a
// harness that wakes its agent when a background command ends (Claude Code's
// background Bash), so an idle agent is woken by what arrives. A wake costs
// such an agent a read of its whole context, so one wake carries all that is
// waiting: the command stays up through a quiet window after each line and
// ends when nothing new came in it, with everything that arrived meanwhile.
//
// A session has one listener. Two would take turns at what it is owed, and
// whatever read each would act on half of it. So a listener holds a lease on
// its session (@yaks/effects `lease`) while it listens, and a second one says
// who holds it (pid, process, since when) and hears nothing. A lease whose
// process is gone is taken at once.
//
// A line is marked said as it is printed, so the printing is the delivery: the
// command's output goes to the agent's own harness, never to a file a second
// loop watches, which can vanish and take every line after it.
//
// Person-written comments on records a session created follow it without a
// claim; once it ends they are held for the project the record is filed under,
// just like mail. On a record a session holds, an outside session hears every
// comment but its own, and a native transcript only a person's: its inputs
// wake it for a model turn.
//
// A person's comment on an open task that is not blocked is for the session at
// work on it, and for nobody else ({@link taken}): the holder hears it, and
// where no live session holds the task one is started on it with the comment
// as its first input (./start.ts). It follows neither the session that filed
// the task nor its project, so the operator is not asked to relay it.
// A mailbox's `mail_route{from, session}` addresses verified correspondence
// directly to an operator ahead of ordinary project routing (./mail-route.ts).
// Otherwise a reply is the old session's while it may still hear it, and the project's
// once it cannot. The session that wrote a letter hears the answer, wherever
// the far side sent it, until that session is over (its harness ended it, or
// its transcript stopped or failed). From then on the reply is held for the
// project it reached (the letter went out from the project's address, so the
// answer is routed to the project, @yaks/mail's `mail.target`), and the next
// session of that project hears it. A session's project is the home of the
// persona it wears (@yaks/persona's `persona.home`, "the project it works
// for"), with every project filed under that home at any depth, since a
// sub-project's work is done under its parent's persona (@yaks/project). A
// persona can run other projects beside its home (@yaks/persona's `runs`
// edge from it to each), and those, with what is filed under them, are its
// projects too: Shep's persona is homed at the graph's project and runs
// the ventures its owner handed it. A session wearing no persona has no
// project and hears only its own replies.
//
// A letter no session wrote to, or whose writer can no longer hear it, is the
// project's from the start: a new letter to the project's address (a platform
// alert, a person's feedback), an answer to a tracker's letter (another graph
// sent it, so this one never kept it), or to a letter that arrived here.
// Nobody else could ever hear it. An address filed under the project
// (@yaks/project's `filed.project` on an entity wearing @yaks/mail's `email`)
// is the project's too, since an entity wears one address: hello@yaks.app,
// where every platform letter asks to be answered, is filed under the
// platform's project, which wears hello@bot.yak.sh. A knock at the project is
// held the same way: the graph's own news for whoever works for it, such as
// a bug the tracker opened (@yaks/heal knocks with the task it files).
//
// What is held for a project a person operates is the operator's alone: a
// project is operated when a session a person opened (`session.operator`)
// wears a persona homed at or running it or a project it is filed under. Shep is
// such a session, and the agents it starts wear the same persona, so without
// this the first of them to call a tool would take the platform's feedback
// at its hook. While no operator can hear, the item stays held, and the next
// session a person opens for the project hears it. Only a project nobody has
// ever operated gives what is held for it to any session that works for it.
//
// Project news reaches a session at work or a standing operator. Other
// native transcripts between turns wake only for items addressed to them.
//
// Nothing starts a session for a held reply when none comes: it waits for
// one. Only a person's comment on an open task does (./start.ts).
//
// Where a project wears `helper`, what is addressed to its operator and no
// person wrote is a helper's to take (./routine.ts marks it `routine` as it is
// written, ./help.ts starts the helper): no session hears a marked item, so
// the operator's own is woken only by a person's words and a helper's hand-up.
//
// Each item is marked `notified` as it is said, so it is said once, including
// one that arrived while nothing was listening: a monitor that expired and was
// armed again hears the gap. A session never hears what it wrote itself, and a
// knock left at two addresses it hears (itself and its project) is said once.
//
// A line carries the item whole, so reading it needs no second command. A
// managed run's receipt (@yaks/spawn's completion: the run's report as a
// comment on its task that knocks whoever started it) is said as the knock it
// is, with where the task stands now.
//
// The graph is a file other processes write, so this reads it again every few
// seconds rather than waiting on commits: @yaks/client's `watch` hears only the
// commits made in its own process.

import type { Access, Actor, Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { signed } from '@yaks/graph/provenance'
import { Refused, Stale } from '@yaks/graph/errors'
import { held as leased, holding } from '@yaks/effects/lease'
import { token } from '@yaks/graph/sha256'
import { human } from '@yaks/id'
import { called } from '@yaks/id/graph'
import { drawn, eids as mentioned, type Ids } from '@yaks/markdown/structural'
import { statusOf } from '@yaks/task'
import {
  absent,
  type And,
  and,
  type Clause,
  eq,
  every,
  fields,
  type Input,
  line,
  list,
  or,
  present,
  walk,
} from '@yaks/query'
import { quotes } from '@yaks/memory'
import { safe } from '@yaks/text'
import type { Vocab } from '@yaks/vocab'
import { CLAIM, SESSION } from './comp.ts'
import { MAIL_RECIPIENT, MAIL_SESSION } from './mail-route.ts'
import { holders, operate } from './operating.ts'
import { planWaits } from './plan-wait.ts'
import { predecessor } from './predecessor.ts'

let NOTIFIED = 'notified'
// A helper's to take (./help.ts): no session's listener says it.
let ROUTINE = 'routine'

let str = (v: unknown): string => typeof v == 'string' ? v : ''
let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let fold = (text: string): string => text.replace(/\s+/g, ' ').trim()
let value = (eids: Eid[]): Input => eids.length == 1 ? eids[0] : list(...eids)

/** The queries for what is addressed to one session and not yet said, with
 * every comment on what it holds unless `claimedComments` is false. Each
 * asks about one component the graph declares; a graph without knocks or
 * letters has nothing to hear about them. */
let addressedTo = (
  vocab: Vocab,
  session: Eid,
  claimedComments = true,
): And[] => {
  let has = (name: string) => !!vocab.comp(name)
  let unsaid = (...clauses: Clause[]) => and(...clauses, absent(NOTIFIED))
  return [
    ...has('comment') && claimedComments
      ? [
        unsaid(
          present('comment'),
          eq(`comment.target.${CLAIM}.session`, session),
        ),
      ]
      : [],
    ...has('knock')
      ? [
        unsaid(present('knock'), absent(ROUTINE), eq('knock.target', session)),
        unsaid(
          present('knock'),
          absent(ROUTINE),
          eq(`knock.target.${CLAIM}.session`, session),
        ),
      ]
      : [],
    ...has('deliver')
      ? [unsaid(present('deliver'), eq('deliver.to', session))]
      : [],
    ...has('mail') && has(MAIL_SESSION)
      ? [unsaid(present('mail'), eq(MAIL_RECIPIENT, session))]
      : [],
  ]
}

/** How each of these sessions that is over came to be: `ended` where its
 * harness ended it, else its transcript's `stopped` or `failed`. Late output
 * cannot hide a stop; a settled turn is still live. A failed transcript is
 * over for what reaches it through what it wrote or holds, but what is said
 * to it by name opens its next turn (./bus.ts). */
export let ends = async (
  graph: Pick<Graph, 'read'>,
  sessions: Bundle[],
): Promise<Map<Eid, 'ended' | 'stopped' | 'failed'>> => {
  let gone = sessions.filter((s) => comp(s, SESSION).ended == true)
  let live = sessions.filter((s) => comp(s, SESSION).ended != true)
  let resting = live.length
    ? await graph.read(and(
      eq('entity.eid', value(live.map((s) => s.entity.eid))),
      eq(`${SESSION}.status`, list('stopped', 'failed')),
      fields('entity.eid', `${SESSION}.status`),
    ))
    : []
  return new Map([
    ...gone.map((s) => [s.entity.eid, 'ended'] as const),
    ...resting.map((s) =>
      [
        s.entity.eid,
        comp(s, SESSION).status == 'failed' ? 'failed' : 'stopped',
      ] as const
    ),
  ])
}

/** The sessions whose harness ended or whose transcript stopped or failed
 * ({@link ends}). */
export let ended = async (
  graph: Pick<Graph, 'read'>,
  sessions: Bundle[],
): Promise<Set<Eid>> => new Set((await ends(graph, sessions)).keys())

let eids = (rows: Bundle[]): Eid[] => rows.map((b) => b.entity.eid)

/** The native transcripts among the sessions `clauses` pick, read with
 * `props`: no `process` running it outside the graph, no outside harness's
 * `log` read into it, and a `using` entry. The session's own row is asked
 * first, in a read of its own: in one statement SQLite looks for the `using`
 * through every candidate's entries whatever the tests beside it say, an
 * imported transcript's whole log included, on every pass of the bus. */
export let natives = async (
  graph: Pick<Graph, 'vocab' | 'read'>,
  clauses: Clause[],
  props: string[],
): Promise<Bundle[]> => {
  let own = eids(
    await graph.read(and(
      ...clauses,
      present(SESSION),
      ...graph.vocab.comp('process') ? [absent('process')] : [],
      ...graph.vocab.prop(SESSION, 'transcript')
        ? [absent(`${SESSION}.transcript`)]
        : [],
      fields('entity.eid'),
    )),
  )
  return own.length
    ? await graph.read(and(
      eq('entity.eid', value(own)),
      present('entries.using'),
      fields(...props),
    ))
    : []
}

// The transcript statuses of a turn in progress: the model or a tool owes it
// an answer.
let WORKING = ['pending', 'running']

/** Which of these native transcripts are at work, mid-turn: only such a one
 * hears what is held for its project. A status is read off the transcript's
 * entries, so it is asked of native transcripts alone, never of an outside
 * session's long log. */
export let atWork = async (
  graph: Pick<Graph, 'read'>,
  sessions: Eid[],
): Promise<Eid[]> =>
  sessions.length
    ? eids(
      await graph.read(and(
        eq('entity.eid', value(sessions)),
        eq(`${SESSION}.status`, list(...WORKING)),
        fields(`${SESSION}.persona`),
      )),
    )
    : []

/** Every project, by the project it is filed under (@yaks/project's
 * sub-projects, `filed.project`), or '' at the top. */
export type Projects = Map<Eid, Eid>

/** The graph's {@link Projects}: one read of the projects alone. A walk down
 * `filed.project` from a project would pass through every task filed there. */
export let projects = async (
  graph: Pick<Graph, 'vocab' | 'read'>,
): Promise<Projects> =>
  new Map(
    graph.vocab.prop('filed', 'project') && graph.vocab.comp('project')
      ? (await graph.read(and(present('project'), fields('filed.project'))))
        .map((b) => [b.entity.eid, str(comp(b, 'filed').project)])
      : [],
  )

/** A project and every project it is filed under, nearest first. */
export let above = (tree: Projects, project: Eid): Eid[] => {
  let found = [project]
  for (let up = tree.get(project); up && !found.includes(up);) {
    found.push(up)
    up = tree.get(up)
  }
  return found
}

type Routing = Pick<Graph, 'vocab' | 'read' | 'get'>

/** The projects each of these personas works for at the top: its home, and
 * each project it runs beside it (@yaks/persona's `runs` edges). */
let roots = async (
  g: Routing,
  personas: Eid[],
): Promise<Map<Eid, Eid[]>> => {
  let out = new Map(personas.map((p) => [p, [] as Eid[]]))
  if (!personas.length || !g.vocab.prop('persona', 'home')) return out
  for (let b of await g.get(personas, ['persona'])) {
    let home = str(comp(b, 'persona').home)
    if (home) out.get(b.entity.eid)?.push(home)
  }
  for (let b of await ran(g, eq('edge.from', value(personas)))) {
    out.get(str(comp(b, 'edge').from))?.push(str(comp(b, 'edge').to))
  }
  return out
}

/** The `runs` edges `clause` picks, each with its ends: none in a store
 * without edges. */
let ran = async (g: Routing, clause: Clause): Promise<Bundle[]> =>
  g.vocab.comp('runs') && g.vocab.comp('edge')
    ? await g.read(and(present('runs'), clause, fields('edge.from', 'edge.to')))
    : []

/** The personas that work for any of these projects at the top: homed at
 * one, or running one. */
let reaching = async (g: Routing, projects: Eid[]): Promise<Eid[]> =>
  projects.length && g.vocab.prop('persona', 'home')
    ? [
      ...new Set([
        ...eids(
          await g.read(and(
            eq('persona.home', value(projects)),
            fields('entity.eid'),
          )),
        ),
        ...(await ran(g, eq('edge.to', value(projects))))
          .map((b) => str(comp(b, 'edge').from)),
      ]),
    ]
    : []

let operators = async (
  g: Routing,
  reached: Eid[],
  tree?: Projects,
  standing = false,
): Promise<Map<Eid, Eid>> => {
  if (!reached.length || !g.vocab.prop(SESSION, 'operator')) return new Map()
  let known = tree ?? await projects(g)
  let homes = new Map(reached.map((p) => [p, above(known, p)]))
  let choices = [...new Set([...homes.values()].flat())]
  // The session holding a project's operator lock (./operating.ts) is its
  // operator while it listens, whatever else is open, standing or ended.
  let locks = await holders(g, choices)
  let locked = new Map<Eid, Eid>()
  for (let [project, ancestors] of homes) {
    let holder = ancestors.map((p) => locks.get(p)).find(Boolean)
    if (holder) locked.set(project, holder)
  }
  if (locked.size == homes.size) return locked
  let personas = await reaching(g, choices)
  if (!personas.length) return locked
  let open = await g.read(and(
    eq(SESSION + '.operator', 'true'),
    eq(SESSION + '.persona', value(personas)),
    absent(SESSION + '.ended'),
    ...standing ? [present(SESSION + '.standing')] : [],
    fields(SESSION + '.persona', SESSION + '.standing'),
  ))
  let gone = await ended(g, open)
  let live = open.filter((s) => !gone.has(s.entity.eid))
  if (!live.length) return locked
  let persona = (b: Bundle) => str(comp(b, SESSION).persona)
  let tops = await roots(g, [...new Set(live.map(persona))])
  // With one operator there is no transcript ordering to read.
  let ranked = live.length == 1
    ? live
    : (await Promise.all(live.map(async (s) => {
      let [entry] = await g.read(
        line`.entry.session=${s.entity.eid}&.order=-entry.seq&.limit=1&.fields=created.at`,
      )
      return { s, at: str(comp(entry, 'created').at) }
    }))).sort((a, b) =>
      Number(!!comp(b.s, SESSION).standing) -
        Number(!!comp(a.s, SESSION).standing) || b.at.localeCompare(a.at)
    ).map(({ s }) => s)
  let out = new Map<Eid, Eid>(locked)
  for (let [project, ancestors] of homes) {
    if (out.has(project)) continue
    let operator = ranked.find((s) =>
      tops.get(persona(s))?.some((p) => ancestors.includes(p))
    )
    if (operator) out.set(project, operator.entity.eid)
  }
  return out
}

/** The project's operator who can still hear it, on this project or an
 * ancestor. Its standing operator comes first, then the one who spoke last. */
export let operatorOf = async (
  g: Routing,
  project: Eid,
): Promise<Eid | undefined> => (await operators(g, [project])).get(project)

/** The standing operator for a project, if it can hear. */
export let standingOperatorOf = async (
  g: Routing,
  project: Eid,
): Promise<Eid | undefined> =>
  (await operators(g, [project], undefined, true)).get(project)

/** A project and every project filed under it at any depth. */
export let below = (tree: Projects, project: Eid): Eid[] => {
  let found = [project], seen = new Set(found)
  for (let i = 0; i < found.length; i++) {
    for (let [p, parent] of tree) {
      if (parent == found[i] && !seen.has(p)) found.push(p), seen.add(p)
    }
  }
  return found
}

/** The projects a session works for: the home of the persona it wears and
 * each project the persona runs, with every project filed under one at any
 * depth, from `tree` when the caller keeps one. None when it wears no
 * persona. */
export let worksFor = async (
  graph: Pick<Graph, 'vocab' | 'read' | 'get'>,
  s: Bundle | undefined,
  tree?: Projects,
): Promise<Eid[]> => {
  let persona = str(comp(s, SESSION).persona)
  if (!persona) return []
  let tops = (await roots(graph, [persona])).get(persona) ?? []
  if (!tops.length) return []
  let known = tree ?? await projects(graph)
  return [...new Set(tops.flatMap((p) => below(known, p)))]
}

/** The projects among `reach` that no person operates: none of them is the
 * home of a persona a session a person opened (`session.operator`) wears, a
 * project it runs, or filed under one, whether or not that session can hear
 * now. What
 * is held for an operated project waits for its operator. */
let unoperated = async (
  graph: Pick<Graph, 'vocab' | 'read' | 'get'>,
  reach: Eid[],
  tree?: Projects,
): Promise<Eid[]> => {
  if (!reach.length || !graph.vocab.prop(SESSION, 'operator')) return reach
  let worn = await graph.read(
    line`.${SESSION}.operator=true&.${SESSION}.persona&.fields=${SESSION}.persona`,
  )
  let personas = [...new Set(worn.map((b) => str(comp(b, SESSION).persona)))]
  let run = [...(await roots(graph, personas)).values()].flat()
  if (!run.length) return reach
  let known = tree ?? await projects(graph)
  let operated = new Set(run.flatMap((home) => below(known, home)))
  return reach.filter((p) => !operated.has(p))
}

/** The native transcripts eligible for these projects' held news: sessions
 * at work and the standing operator. Whether an item is held yet is
 * {@link held}'s to say. */
export let heirs = async (
  graph: Pick<Graph, 'vocab' | 'read' | 'get'>,
  letters: Bundle[],
): Promise<Eid[]> => {
  if (!graph.vocab.prop('persona', 'home')) return []
  // Many unread comments can share a target. Read each target's filing once
  // through this same caller's graph, then retain the items' project order.
  let targets = [
    ...new Set(
      letters.filter((b) => b.comment).map((b) =>
        str(comp(b, 'comment').target)
      ),
    ),
  ]
  let filed = new Map(
    (targets.length ? await graph.get(targets, ['filed']) : []).map((
      b,
    ) => [b.entity.eid, str(comp(b, 'filed').project)]),
  )
  let reached = [
    ...new Set(
      letters.map((b) =>
        b.comment
          ? filed.get(str(comp(b, 'comment').target)) ?? ''
          : str(comp(b, 'mail').target) || str(comp(b, 'knock').target)
      ).filter(Boolean),
    ),
  ]
  if (!reached.length) return []
  let homes = [
    ...new Set(
      [
        ...reached,
        ...graph.vocab.prop('filed', 'project') && graph.vocab.comp('project')
          ? eids(
            await graph.read(and(
              present('project'),
              or(...reached.map((p) => walk('filed.project', '<-', p))),
              fields('entity.eid'),
            )),
          )
          : [],
      ],
    ),
  ]
  // The native transcripts wearing a persona homed there or running one of
  // them, then those at work. The status is a read of its own: in one
  // statement SQLite reads it off every session the path finds, outside ones
  // included, before the tests beside it. An ended session is neither at work
  // nor an operator who can hear, so only those not ended are asked for a
  // `using` entry: asked of every session a persona ever wore, the box's
  // 13,857 native transcripts, that search read 72 MB of entries for 11 s
  // (bug 8f151260), where 27 are not ended.
  let personas = await reaching(graph, homes)
  if (!personas.length) return []
  let homed = await natives(
    graph,
    [
      eq(`${SESSION}.persona`, value(personas)),
      ...graph.vocab.prop(SESSION, 'ended') ? [absent(`${SESSION}.ended`)] : [],
    ],
    ['session.standing', 'session.operator'],
  )
  let working = await atWork(graph, eids(homed))
  let standing = new Set(
    eids(
      homed.filter((b) =>
        comp(b, SESSION).operator == true && comp(b, SESSION).standing
      ),
    ),
  )
  if (!standing.size) return working
  // A reached address stands for the project it is filed under.
  let named = (await graph.get(reached, ['project', 'filed'])).flatMap((b) =>
    b.project ? [b.entity.eid] : [str(comp(b, 'filed').project)].filter(Boolean)
  )
  let selected = await operators(graph, [...new Set(named)], undefined, true)
  return [
    ...new Set([
      ...working,
      ...[...selected.values()].filter((s) => standing.has(s)),
    ]),
  ]
}

let unaddressedMail = (vocab: Vocab): Clause[] =>
  vocab.comp(MAIL_SESSION) ? [absent(MAIL_RECIPIENT)] : []

/** The letters that reached these projects (any, left out), unsaid: every
 * arrival (no `deliver`), a new letter or an answer, whether or not this graph
 * kept the letter it answers. */
export let arrived = (vocab: Vocab, projects?: Eid[]): And =>
  and(
    present('mail'),
    absent('deliver'),
    absent(ROUTINE),
    ...unaddressedMail(vocab),
    projects ? eq('mail.target', value(projects)) : present('mail.target'),
    absent(NOTIFIED),
  )

/** The knocks at these projects (any project, left out), unsaid, less those a
 * helper takes (./help.ts `routine`). */
export let knocked = (projects?: Eid[]): And =>
  and(
    present('knock'),
    absent(ROUTINE),
    projects
      ? eq('knock.target', value(projects))
      : present('knock.target.project'),
    absent(NOTIFIED),
  )

/** Which of these comments a session at work on their task takes up: a
 * person's, on an open task that is not blocked. The vocabulary's
 * `session_start` owes a start for one whose task no live session holds, by
 * these same tests. None in a graph that knows no person or task. */
export let taken = async (
  graph: Pick<Graph, 'vocab' | 'read'>,
  comments: Eid[],
): Promise<Set<Eid>> => {
  let has = (name: string) => !!graph.vocab.comp(name)
  if (!comments.length || !has('person') || !has('task')) return new Set()
  return new Set(eids(
    await graph.read(and(
      eq('entity.eid', value(comments)),
      present('created.by.person'),
      absent('created.via.session'),
      present('comment.target.task'),
      ...['completed', 'cancelled', 'blocked'].filter(has)
        .map((mark) => absent(`comment.target.${mark}`)),
      fields('entity.eid'),
    )),
  ))
}

/** Unsaid person-written comments on records filed under these projects and
 * created through a session. They are that session's while it can hear, then
 * the project's. */
export let commented = (projects?: Eid[]): And =>
  and(
    present('comment'),
    present('comment.target.created.via.session'),
    absent('created.via.session'),
    projects
      ? eq('comment.target.filed.project', value(projects))
      : present('comment.target.filed.project'),
    absent(NOTIFIED),
  )

/** The addresses filed under these projects: entities wearing `email` that
 * are not projects themselves. A letter to one reached the project. */
let addresses = async (
  graph: Pick<Graph, 'vocab' | 'read'>,
  projects: Eid[],
): Promise<Eid[]> =>
  graph.vocab.comp('email') && graph.vocab.prop('filed', 'project')
    ? (await graph.read(and(
      present('email'),
      absent('project'),
      eq('filed.project', value(projects)),
    ))).map((b) => b.entity.eid)
    : []

// The unsaid comments a person wrote are few, so they are sought first and
// only those tested for where they are filed. Asked in one statement, SQLite
// walked every record filed under the projects: 0.8 s of each listener's pass.
let filedComments = async (
  graph: Pick<Graph, 'vocab' | 'read'>,
  projects: Eid[],
): Promise<Bundle[]> => {
  let unsaid = eids(await graph.read(unsaidComments(graph.vocab)))
  return unsaid.length
    ? await graph.read(and(
      eq('entity.eid', value(unsaid)),
      ...commented(projects).clauses,
      every(),
    ))
    : []
}

/** What is held for these projects, unsaid: every knock at one, each letter
 * that answers no letter or one no session wrote, and replies to letters or
 * comments on records created by another session that is over. */
export let held = async (
  graph: Pick<Graph, 'vocab' | 'read' | 'get'>,
  session: Eid,
  projects: Eid[],
): Promise<Bundle[]> => {
  if (!projects.length) return []
  let knocks = graph.vocab.comp('knock')
    ? await graph.read(and(...knocked(projects).clauses, every()))
    : []
  let filed =
    graph.vocab.comp('comment') && graph.vocab.prop('filed', 'project')
      ? await filedComments(graph, projects)
      : []
  // A comment a session at work takes up is never the project's.
  let working = await taken(graph, eids(filed))
  let comments = filed.filter((b) => !working.has(b.entity.eid))
  let reach = [...projects, ...await addresses(graph, projects)]
  let mail = graph.vocab.comp('mail')
    ? await graph.read(and(...arrived(graph.vocab, reach).clauses, every()))
    : []
  let replies = [...mail, ...comments]
  if (!replies.length) return knocks
  let to = (b: Bundle) =>
    str(comp(b, 'comment').target) || str(comp(b, 'mail').reply_to)
  let answered = [...new Set(replies.map(to).filter(Boolean))]
  let writer = new Map(
    (answered.length ? await graph.get(answered, ['created']) : [])
      .map((b) => [b.entity.eid, str(comp(b, 'created').via)]),
  )
  let vias = [...new Set(writer.values())].filter(Boolean)
  let sessions = vias.length
    ? await graph.read(and(
      eq('entity.eid', value(vias)),
      present(SESSION),
      fields('session.ended'),
    ))
    : []
  let gone = await ended(
    graph,
    sessions.filter((s) => s.entity.eid != session),
  )
  let wrote = new Set(sessions.map((s) => s.entity.eid))
  let by = (b: Bundle) => writer.get(to(b)) ?? ''
  return [
    ...knocks,
    ...replies.filter((b) =>
      gone.has(by(b)) || (!b.comment && !wrote.has(by(b)))
    ),
  ]
}

/** Who wrote an item: the run it came through, else the identity. */
let author = (b: Bundle): string =>
  str(comp(b, 'created').via) || str(comp(b, 'created').by)

/** An item's words. A knock's ride in `doc` or, from a session's own notices
 * (wake.ts), in `content{body}`; a letter delivered is said by its subject. */
export let words = (b: Bundle): string => {
  let doc = comp(b, 'doc')
  return fold(
    b.deliver
      ? str(doc.title)
      : str(doc.body) || str(doc.title) || str(comp(b, 'content').body),
  )
}

/** Who an item is said to be from: the session it came through, else the
 * identity that wrote it. A door that is no session (a web process a person
 * wrote through) is not who it is from. */
export let writer = (b: Bundle, sessions: Set<Eid>): string => {
  let { by, via } = comp(b, 'created')
  return sessions.has(str(via)) ? str(via) : str(by) || str(via)
}

/** One item as the line a monitor shows. `named` gives the readable id of an
 * entity the item points at, where it could be read, `state` where a task
 * it is about stands, `by` who it is from ({@link writer}), and `ids` what
 * each eid its words hold is called, else it is drawn as its short handle. */
export let said = (
  vocab: Vocab,
  b: Bundle,
  named: (eid: string) => string,
  state: (eid: string) => string = () => '',
  by = author(b),
  ids?: Ids,
): string => {
  let id = human(vocab)(b)
  let from = by ? ` from ${named(by)}` : ''
  let on = str(comp(b, 'comment').target)
  let stands = state(on) ? ` (${state(on)})` : ''
  let line = b.comment && b.knock
    ? `knock ${id} on ${named(on)}${stands}${from}`
    : b.comment
    ? `comment ${id} on ${named(on)}${from}`
    : b.knock
    ? `knock ${id} at ${named(str(comp(b, 'knock').target))}${from}`
    : `mail ${id} from ${str(comp(b, 'mail').from) || named(by)}`
  let text = drawn(words(b), ids)
  return safe(text ? `${line}: ${text}` : line)
}

/** What {@link listen} needs besides the tool's own context. */
export type Ear = {
  /** where each line goes; the command line prints it. One that throws ends
   * the listening with the line unmarked, so the next listener says it */
  out: (line: string) => void
  /** how long to wait between reads, in milliseconds, or what to wait for */
  every: number | (() => Promise<void>)
  /** end once something was said and nothing new came for `quiet` */
  once?: boolean
  /** with `once`, how long nothing new must come before it ends, in
   * milliseconds (default 0: end with the first read that says anything) */
  quiet?: number
  /** the clock the quiet window is read from (default `Date.now`) */
  now?: () => number
  /** stops the loop when it aborts; a command under a monitor stops when its
   * process is killed, so this is for a program that runs it in-process */
  stop?: AbortSignal
  /** the process listening (@yaks/process), which holds the session while it
   * does: one listener at a time (default: none is held) */
  holder?: Eid
  /** whether another listener's process is over, so the session is free
   * (@yaks/process `gone`) */
  gone?: (holder: Eid) => boolean | Promise<boolean>
  /** told once when knocks at the session have waited {@link OVERDUE} unsaid
   * while this listened; the command line reports it to the tracker */
  fault?: (error: Error) => void
}

/** How long a knock at a session may stand unsaid, by its listener or a helper
 * (./help.ts: half an hour behind one at work, half an hour's wait for room),
 * before it is a fault, in milliseconds. */
export let OVERDUE = 90 * 60_000

// How often a listener looks for overdue knocks.
let LOOK = 5 * 60_000

// The knocks at a session nobody has said since `before`, a helper's to take
// among them. A session's knock at itself is never said to it, and one paused
// for its plan hears nothing until the reset.
let overdue = async (
  graph: Pick<Graph, 'vocab' | 'read' | 'get'>,
  session: Eid,
  before: number,
): Promise<Bundle[]> => {
  if (!graph.vocab.comp('knock')) return []
  let rows = await graph.read(and(
    present('knock'),
    eq('knock.target', session),
    absent(NOTIFIED),
    fields('created.at', 'created.by', 'created.via'),
  ))
  let late = rows.filter((b) =>
    author(b) != session && Date.parse(str(comp(b, 'created').at)) < before
  )
  return late.length && !(await planWaits(graph, [session])).has(session)
    ? late
    : []
}

// How long a listener's lease stands unrenewed. One whose process is gone is
// taken at once, so this is long enough to write seldom.
let ATTENDED = 5 * 60_000

// Who holds the session, for the listener that may not.
let heldBy = async (
  graph: Access,
  session: Eid,
  name: string,
): Promise<string> => {
  let holder = (await leased(graph, name))?.holder
  let rows = await graph.get([session, ...holder ? [holder] : []])
  let row = (eid?: Eid) => rows.find((b) => b.entity.eid == eid)
  let mine = row(session)
  let at = comp(row(holder ?? undefined), 'created').at
  let { pid, command } = comp(row(holder ?? undefined), 'process')
  return `${mine ? human(graph.vocab)(mine) : session} already has a ` +
    `listener, so this one hears nothing: pid ${pid ?? 'unknown'}, process ` +
    `${holder ?? 'unknown'}${command ? ` (${command})` : ''}` +
    `${at ? `, since ${at}` : ''}`
}

let pause = (every: Ear['every'], stop?: AbortSignal) =>
  typeof every == 'function' ? every() : new Promise<void>((done) => {
    let finish = () => {
      clearTimeout(timer)
      stop?.removeEventListener('abort', finish)
      done()
    }
    let timer = setTimeout(finish, every)
    stop?.addEventListener('abort', finish, { once: true })
    if (stop?.aborted) finish()
  })

/** Select what this listener hears. Addressed items do not wait for a turn;
 * project-held items are read only for a session eligible to hear them.
 * Author exclusion and deduplication are shared by the native bus and outside
 * listeners. */
export let pendingItems = async (
  session: Eid,
  native: boolean,
  working: boolean,
  addressed: Bundle[],
  held: () => Bundle[] | Promise<Bundle[]>,
): Promise<Bundle[]> => {
  let seen = new Set<Eid>()
  let items: Bundle[] = []
  for (
    let b of [
      ...addressed,
      ...!native || working ? await held() : [],
    ]
  ) {
    if (
      seen.has(b.entity.eid) || author(b) == session
    ) {
      continue
    }
    seen.add(b.entity.eid)
    items.push(b)
  }
  return items
}

/** Unsaid items, and for the record each answers the session that created it
 * and, where asked, the session holding it, with the comments among them only
 * that holder hears ({@link taken}). */
export type Routes = {
  items: Bundle[]
  creators: Map<Eid, string>
  holders: Map<Eid, string>
  taken: Set<Eid>
}

/** The session an item follows for having created what it answers: none for a
 * comment a session at work takes up. */
export let creatorOf = (r: Routes, b: Bundle, on: string): string =>
  r.taken.has(b.entity.eid) ? '' : r.creators.get(on) ?? ''
/** What a caller already read for {@link pending}: the unsaid comments and
 * replies it may route, and the graph's projects when it keeps them. */
export type News = { comments: Routes; replies: Routes; projects?: Projects }

let routed = async (
  graph: Pick<Graph, 'vocab' | 'read'>,
  query: And,
  name: string,
  prop: string,
  ids?: Eid[],
  claimed = false,
): Promise<Routes> => {
  let none = new Map<Eid, string>()
  if (ids && !ids.length) {
    return { items: [], creators: none, holders: none, taken: new Set() }
  }
  let items = graph.vocab.comp(name)
    ? await graph.read(
      ids ? and(eq('entity.eid', value(ids)), ...query.clauses) : query,
    )
    : []
  let targets = [...new Set(items.map((b) => str(comp(b, name)[prop])))]
  let rows = targets.length
    ? await graph.read(and(
      eq('entity.eid', value(targets)),
      fields('created.via', ...claimed ? [`${CLAIM}.session`] : []),
    ))
    : []
  let by = (name: string, prop: string) =>
    new Map(rows.map((b) => [b.entity.eid, str(comp(b, name)[prop])]))
  return {
    items,
    creators: by('created', 'via'),
    holders: claimed ? by(CLAIM, 'session') : none,
    taken: claimed ? await taken(graph, eids(items)) : new Set(),
  }
}

let unsaidComments = (vocab: Vocab): And =>
  and(
    present('comment'),
    absent(NOTIFIED),
    ...vocab.comp('person') ? [present('created.by.person')] : [],
    absent('created.via.session'),
    fields('comment.target'),
  )

/** Unread human comments, their targets' creators and the sessions holding
 * those targets, through the caller's scope: every one, or those among `ids`.
 * A person's are sought from the few people's own writes, so the read grows
 * with what people write, not with every agent's comment never said. */
export let comments = (
  graph: Pick<Graph, 'vocab' | 'read'>,
  ids?: Eid[],
): Promise<Routes> =>
  routed(
    graph,
    unsaidComments(graph.vocab),
    'comment',
    'target',
    ids,
    true,
  )

/** Unread replies and the writers they answer, without walking a writer's
 * work: every one, or those among `ids`. */
export let replies = (
  graph: Pick<Graph, 'vocab' | 'read'>,
  ids?: Eid[],
): Promise<Routes> =>
  routed(
    graph,
    and(
      present('mail.reply_to'),
      absent(NOTIFIED),
      absent(ROUTINE),
      ...unaddressedMail(graph.vocab),
      fields('mail.reply_to', 'mail.target'),
    ),
    'mail',
    'reply_to',
    ids,
  )

/** One thing a session has yet to hear: the item, its readable line, and the
 * other knocks that say the same from the same writer, left at another
 * address the session hears (itself and its project, say). They are one
 * knock, said once and marked said together. `starter` is the session that
 * started the one the item was written through (`spawned.parent`), where one
 * did: to that session the item is its worker's report. */
export type Owed = {
  item: Bundle
  line: string
  same: Bundle[]
  starter?: Eid
}

/** What this session has yet to hear. */
export let pending = async (
  graph: Pick<Graph, 'vocab' | 'read' | 'get'>,
  session: Eid,
  news?: News,
): Promise<Owed[]> => {
  if ((await planWaits(graph, [session])).has(session)) return []
  let vocab = graph.vocab
  // A person's comment on a record the session created or holds reaches
  // native and outside sessions alike, and one a session at work takes up
  // only its holder. An agent's comment on a held record reaches an outside
  // session only.
  let [owner] = await graph.read(
    and(
      eq('entity.eid', session),
      fields('session.persona', 'session.operator', 'session.standing'),
    ),
  )
  let [process] = vocab.comp('process')
    ? await graph.get([session], ['process'])
    : []
  let native = !process?.process &&
    (await graph.read(
        line`.entity.eid=${session}&.entries.using&.fields=entity.eid&.limit=1`,
      )).length > 0
  let addressed: Bundle[] = []
  // Restrict to unsaid human comments before inspecting the creator of each
  // target. A correlated target join scanned already-delivered history.
  let received = news ??
    { comments: await comments(graph), replies: await replies(graph) }
  let mine = (r: Routes, name: string, prop: string) =>
    r.items.filter((b) => {
      let on = str(comp(b, name)[prop])
      return creatorOf(r, b, on) == session || r.holders.get(on) == session
    }).map((b) => b.entity.eid)
  let ids = [
    ...mine(received.comments, 'comment', 'target'),
    ...mine(received.replies, 'mail', 'reply_to'),
  ]
  if (ids.length) addressed.push(...await graph.get(ids))
  let queries = addressedTo(vocab, session, !native)
  if (queries.length) {
    addressed.push(...await graph.read(and(or(...queries), every())))
  }
  // A session with no project can hear only its addressed items. Deriving
  // its transcript status cannot change that answer and reads its whole log.
  let reach = await worksFor(graph, owner, news?.projects)
  let working = !native ||
    (reach.length > 0 && (await atWork(graph, [session])).length > 0)
  // A session a person opened hears all that is held for its projects; any
  // other only what is held for projects nobody operates. Most passes find
  // nothing held, so the operators are read only when something is.
  let operator = comp(owner, SESSION).operator == true
  let standing = operator && !!comp(owner, SESSION).standing
  let owed = async () => {
    let found = await held(graph, session, reach)
    if (!found.length) return found
    let open: Eid[]
    if (operator) {
      let selected = await operators(graph, reach, news?.projects, true)
      open = reach.filter((p) => {
        let current = selected.get(p)
        return current == session || (!current && working)
      })
    } else {
      open = await unoperated(graph, reach, news?.projects)
    }
    return open.length == reach.length ? found : held(graph, session, open)
  }
  return owing(
    graph,
    await pendingItems(session, native, working || standing, addressed, owed),
  )
}

/** These items as what is owed: each with its line, and a knock that says
 * the same as an earlier one from the same writer folded into that one. */
export let owing = async (
  graph: Pick<Graph, 'vocab' | 'get' | 'read'>,
  items: Bundle[],
): Promise<Owed[]> => {
  if (!items.length) return []
  let vocab = graph.vocab
  let pointed = [
    ...new Set(
      items.flatMap((b) => [
        str(comp(b, 'comment').target),
        str(comp(b, 'knock').target),
        str(comp(b, 'created').via),
        str(comp(b, 'created').by),
      ]).filter(Boolean),
    ),
  ]
  let names = new Map<string, string>(), states = new Map<string, string>()
  let sessions = new Set<Eid>(), starters = new Map<string, Eid>()
  for (let b of await graph.get(pointed)) {
    names.set(b.entity.eid, human(vocab)(b))
    if (b.task) states.set(b.entity.eid, statusOf(vocab, b) ?? '')
    if (b[SESSION]) sessions.add(b.entity.eid)
    let parent = str(comp(b, 'spawned').parent)
    if (parent) starters.set(b.entity.eid, parent as Eid)
  }
  let named = (eid: string) => names.get(eid) ?? eid
  let state = (eid: string) => states.get(eid) ?? ''
  // The words say the id a person wrote, which the store keeps as its eid.
  let ids = await called(graph, items.flatMap((b) => mentioned(words(b))))
  let calls: Ids = (eid) => ids.get(eid)
  // The words an item comes from (`cites` to a memory) follow its line whole:
  // the graph holds them once, where they were said, and the session hearing
  // the item reads them here (@yaks/memory ./quote.ts).
  let cited = await quotes(graph, items.map((b) => b.entity.eid))
  let out: Owed[] = [], knocks = new Map<string, Owed>()
  for (let item of items) {
    let key = item.knock && !item.comment && words(item)
      ? `${author(item)} ${words(item)}`
      : ''
    let first = knocks.get(key)
    if (first) {
      first.same.push(item)
      continue
    }
    let line = [
      said(vocab, item, named, state, writer(item, sessions), calls),
      cited.get(item.entity.eid),
    ].filter(Boolean).join('\n\n')
    let starter = starters.get(str(comp(item, 'created').via))
    let owed: Owed = { item, line, same: [], ...starter ? { starter } : {} }
    if (key) knocks.set(key, owed)
    out.push(owed)
  }
  return out
}

/** An item to mark said: with it the knocks that say the `same`
 * ({@link Owed}), and what lands `together` with its mark or not at all (a
 * native session's input, and for a session started on the item, the session
 * and its claim, ./start.ts). */
export type Said = { item: Bundle; same?: Bundle[]; together?: Bundle[] }

/** The rows that mark an item said, guarded so that only one write does. */
export let marking = ({ item, same = [], together = [] }: Said): Bundle[] => [
  ...together,
  {
    entity: { eid: item.entity.eid },
    [NOTIFIED]: {},
    $was: { [NOTIFIED]: { at: token(null) } },
  },
  ...same.map((b) => ({ entity: { eid: b.entity.eid }, [NOTIFIED]: {} })),
]

/** Mark these items said in one committed batch, each only if nobody has
 * delivered it meanwhile. One somebody has, or whose guard `together` no
 * longer holds, is left out with all that rode with it, and the rest land.
 * Answers the ones that landed. */
export let deliverAll = async (
  graph: Pick<Graph, 'apply'>,
  actor: Actor | null,
  said: Said[],
  when?: NonNullable<Parameters<Graph['apply']>[1]>['when'],
): Promise<Said[]> => {
  while (said.length) {
    try {
      let landed = await graph.apply(signed(said.flatMap(marking), actor), {
        when,
      })
      if (!landed.length) return []
      break
    } catch (error) {
      if (!(error instanceof Stale)) throw error
      let { eid } = error
      let rest = said.filter((s) =>
        !marking(s).some((b) => b.entity.eid == eid)
      )
      said = rest.length < said.length ? rest : []
    }
  }
  return said
}

/** Mark one item said ({@link deliverAll}); whether it landed. */
export let deliver = async (
  graph: Pick<Graph, 'apply'>,
  actor: Actor | null,
  item: Bundle,
  together: Bundle[] = [],
  same: Bundle[] = [],
): Promise<boolean> =>
  (await deliverAll(graph, actor, [{ item, together, same }])).length > 0

/** Take back the mark {@link deliver} set on items whose lines never reached
 * the session, so they are owed again. */
export let undeliver = async (
  graph: Pick<Graph, 'apply'>,
  actor: Actor | null,
  items: Bundle[],
): Promise<void> => {
  if (items.length) {
    await graph.apply(signed(
      items.map((b) => ({ entity: { eid: b.entity.eid }, [NOTIFIED]: null })),
      actor,
    ))
  }
}

/** One pass: say what is addressed to the session and mark each line said. */
export let hear = async (
  graph: Pick<Graph, 'vocab' | 'read' | 'get' | 'apply'>,
  actor: Actor | null,
  session: Eid,
  out: (line: string) => void,
): Promise<number> => {
  let count = 0
  for (let { item, line, same } of await pending(graph, session)) {
    out(line)
    if (!await deliver(graph, actor, item, [], same)) continue
    count++
  }
  return count
}

/** How long what a session is owed waits for more before it wakes the
 * session, in milliseconds: a wake costs a read of its whole context, so one
 * wake carries all that is waiting. */
export let QUIET = 5000

/** How many quiet windows the first thing owed waits at most. Knocks that
 * keep coming inside each window would otherwise hold it from the agent for
 * as long as they came. */
export let HOLD = 6

/** The top projects a session a person opened (`session.operator`) works
 * for, whose operator lock its listening holds: none for any other session. */
let operated = async (
  graph: Pick<Graph, 'vocab' | 'read' | 'get'>,
  session: Eid,
): Promise<Eid[]> => {
  if (!graph.vocab.prop(SESSION, 'operator')) return []
  let [owner] = await graph.read(and(
    eq('entity.eid', session),
    fields('session.persona', 'session.operator'),
  ))
  let persona = str(comp(owner, SESSION).persona)
  if (comp(owner, SESSION).operator != true || !persona) return []
  return (await roots(graph, [persona])).get(persona) ?? []
}

// Only a committed takeover from a session that is over supplies context.
let takeOver = async (
  graph: Pick<Graph, 'vocab' | 'read' | 'get' | 'apply'>,
  actor: Actor | null,
  session: Eid,
  tops: Eid[],
  now: number,
): Promise<string[]> => {
  let previous = new Set<Eid>()
  await operate(graph, actor, session, tops, now, (eid) => previous.add(eid))
  if (!previous.size) return []
  let holders = (await graph.get([...previous], [SESSION]))
    .filter((b) => b[SESSION])
  let gone = await ended(graph, holders)
  return await Promise.all(
    holders.filter((b) => gone.has(b.entity.eid))
      .map((b) => predecessor(graph, b)),
  )
}

type Heard = Access & Partial<Pick<Graph, 'storage'>>

/** Say everything addressed to the session as it arrives, until `stop`
 * aborts or, when `once`, until something was said and nothing new came for
 * `quiet`. Refused while another `holder` is listening to the session. */
export let listen = async (
  graph: Heard,
  actor: Actor | null,
  session: Eid,
  ear: Ear,
): Promise<void> => {
  if (!graph.vocab.comp(NOTIFIED)) {
    throw new Error(
      'session listen marks what it said with `notified`, which @yaks/mail ' +
        'declares — compose that plugin',
    )
  }
  let { holder, gone } = ear
  if (!holder) return attend(graph, actor, session, ear)
  let name = `session listen ${session}`
  let ran = false, lost = false
  await holding(
    graph,
    name,
    {
      holder,
      gone,
      hold: ATTENDED,
      signal: ear.stop ?? new AbortController().signal,
      wait: false,
    },
    async (stop) => {
      ran = true
      await attend(graph, actor, session, { ...ear, stop })
      lost = stop.aborted && !ear.stop?.aborted
    },
  )
  if (!ran || lost) throw new Refused(await heldBy(graph, session, name))
}

let attend = async (
  graph: Heard,
  actor: Actor | null,
  session: Eid,
  ear: Ear,
): Promise<void> => {
  let first = true, prior: unknown
  let now = ear.now ?? Date.now, quiet = ear.quiet ?? 0
  let tops = await operated(graph, session)
  let began: number | undefined, last = 0
  let looked = now(), told = false
  while (!ear.stop?.aborted) {
    // An operator's listening holds its projects' operator lock.
    let start = tops.length
      ? await takeOver(graph, actor, session, tops, now())
      : []
    for (let line of start) ear.out(line)
    let lines = start.length
    // Sample before reading: a commit during hear must be read next beat.
    // SQLite revisions include other processes' commits; watch does not.
    let revision = await graph.storage?.revision?.()
    if (first || revision === undefined || revision !== prior) {
      first = false
      prior = revision
      await hear(graph, actor, session, (line) => (lines++, ear.out(line)))
    }
    if (ear.fault && !told && now() - looked >= LOOK) {
      looked = now()
      let late = await overdue(graph, session, looked - OVERDUE)
      if (late.length) {
        told = true
        ear.fault(
          new Error(
            'Knocks at a session went unsaid while its listener ran: ' +
              late.map((b) => b.entity.eid).join(', ') + ` at ${session}`,
          ),
        )
      }
    }
    if (lines) {
      last = now()
      began ??= last
    }
    if (
      ear.once && began !== undefined &&
      (now() - last >= quiet || now() - began >= quiet * HOLD)
    ) return
    await pause(ear.every, ear.stop)
  }
}
