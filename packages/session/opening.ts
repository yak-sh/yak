// What an agent opens on when it is given a task, wherever it runs: the task
// itself, the words it comes from, what the tasks it requires came to, what
// was asked of it since, and what earlier work on it reported. Every way of
// starting an agent on a task reads it here (./assign.ts), so
// nothing that describes the work travels beside the task.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { human } from '@yaks/id'
import { quotes } from '@yaks/memory'
import { line, sub } from '@yaks/query'
import { statusComps, statusOf } from '@yaks/task'
import { spelled } from '@yaks/tools/readable'
import { asksOn, asksSaid } from './asks.ts'
import { workingLines, workingOn } from './changes.ts'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''

// How many of the newest reports on a task its next run opens on.
let REPORTS = 3

let commentsOn = async (g: Graph, task: Eid, most: number) => {
  if (!g.vocab.comp('comment')) return []
  let order = g.vocab.prop('created', 'at') ? line`.order=-created.at` : line``
  return (await g.read(
    line`.comment.target=${task} ${sub(order)} .limit=${most} *`,
  )).reverse()
}

let indented = (text: string) => text.trim().replaceAll('\n', '\n  ')

// Each task it requires: where it stands, and the last words on it, which are
// a finished run's report.
let required = async (g: Graph, task: Eid): Promise<string[]> => {
  if (!g.vocab.comp('requires') || !g.vocab.comp('edge')) return []
  let links = await g.read(line`.requires&.edge.from=${task} *`)
  let ids = [...new Set(links.map((b) => str(comp(b, 'edge').to)))]
  if (!ids.length) return []
  let rows = await g.get(ids, ['doc', ...statusComps(g.vocab)])
  return await Promise.all(
    rows.filter((b) => b.task).map(async (b) => {
      let [last] = await commentsOn(g, b.entity.eid, 1)
      let said = str(comp(last, 'doc').body)
      return `- ${human(g.vocab)(b)} (${statusOf(g.vocab, b)}) ${
        str(comp(b, 'doc').title)
      }${said ? `:\n  ${indented(said)}` : ''}`
    }),
  )
}

/** Who else is on what `task` changes, as a run starting on it is told: the
 * things changed for the task, or by the session `parent` that starts the run
 * (./changes.ts `workingOn`). Nothing where nobody else is. */
export let others = async (
  g: Graph,
  task: Eid,
  parent?: Eid,
  now: number = Date.now(),
): Promise<string | undefined> => {
  if (!g.vocab.comp('session_change')) return
  let rows = (await Promise.all([
    g.read(line`.session_change.task=${task} .limit=5`),
    parent
      ? g.read(
        line`.session_change.session=${parent} .order=-session_change.at .limit=1`,
      )
      : [],
  ])).flat()
  let on = [...new Set(rows.map((b) => str(comp(b, 'session_change').target)))]
  let found = (await Promise.all(on.map((t) => workingOn(g, t, now)))).flat()
    .filter((r) => r.task != task && r.now)
  if (!found.length) return
  let names = new Map(
    (await g.get(
      [...new Set(found.map((r) => r.session))],
      ['session', ...g.vocab.comp('relayed') ? ['relayed'] : []],
    )).map((b) => [
      b.entity.eid,
      str(comp(b, 'relayed').agent) || human(g.vocab)(b),
    ]),
  )
  return [
    'Others are changing the same things as this task.',
    ...workingLines(found, now, (r) => names.get(r.session) ?? r.session),
  ].join('\n')
}

/** The task made for the helper `child` where its caller sent words and named
 * no task: the same each time the call is replayed. */
export let briefTask = (child: Eid): Eid => derivedEid(`task:${child}`)

/** `task` with `words` added to its body, and the write that keeps them there:
 * where words sent beside a task go, so its next run reads them too. */
export let adding = (
  task: Bundle,
  words: string,
): { task: Bundle; edit: Bundle } => {
  let was = (task.doc as Comp | undefined)?.body
  let body = [was, words].filter(Boolean).join('\n\n')
  return {
    task: { ...task, doc: { ...comp(task, 'doc'), body } },
    edit: {
      entity: { eid: task.entity.eid },
      doc: { body },
      $was: { doc: { body: token(was ?? null) } },
    },
  }
}

/** What each of `tasks` says to whoever takes it, one text a task: its title
 * and body, the words it cites, what it requires, and its comments. An agent on
 * another machine, whose graph does not hold the task, is given this alone. */
export let briefing = async (g: Graph, tasks: Bundle[]): Promise<string[]> => {
  let eids = tasks.map((b) => b.entity.eid)
  let [on, said] = await Promise.all([asksOn(g, eids), quotes(g, eids)])
  return await Promise.all(tasks.map(async (task) => {
    let { eid } = task.entity
    let title = str(comp(task, 'doc').title).trim()
    let body = str(comp(task, 'doc').body).trim()
    let asks = on.get(eid) ?? []
    let asked = new Set(asks.map((b) => b.entity.eid))
    let [needs, comments] = await Promise.all([
      required(g, eid),
      commentsOn(g, eid, asks.length + REPORTS),
    ])
    let reports = comments.filter((b) => !asked.has(b.entity.eid))
      .slice(-REPORTS)
    return await spelled(
      g,
      [
        // A body that opens with its title, as a brief's does, says it once.
        !(title && body.startsWith(title)) && title,
        body,
        said.get(eid),
        needs.length &&
        ['The tasks it requires, and what they came to:', ...needs].join('\n'),
        asks.length &&
        [
          'Asked of this work so far, oldest first. Later feedback can revise earlier requests.',
          ...await asksSaid(g, asks),
        ].join('\n'),
        reports.length &&
        [
          'The newest comments on it, such as what earlier work reported, oldest first. Go on from there.',
          ...await asksSaid(g, reports),
        ].join('\n'),
      ].filter(Boolean).join('\n\n'),
    )
  }))
}

/** What a run is told of the task it holds, beside the task's own words
 * ({@link briefing}): that it is its own, and where its work goes. A `brief`
 * task was made from the words the run was started with ({@link briefTask}):
 * its report completes it (./finished.ts `kept`), so it is not told to. */
export let holding = (
  g: Graph,
  task: Bundle,
  brief = false,
): Promise<string> => {
  let name = human(g.vocab)(task)
  let closing = brief
    ? 'Your final reply is kept as its report and marks it done, so there is nothing to close.'
    : `When its work is complete, mark it done with graph_apply \`{"bundles":[{"entity":{"eid":"${name}"},"completed":{}}]}\` (its status is computed from that); otherwise leave it open and say what is left. Your final reply is kept as its report.`
  return spelled(
    g,
    `Your task is ${name}, and it is yours: you hold its claim. Keep what you find or decide on it, as a comment or in its body. If it is already done or no longer wanted, close it and say why; if only a person can decide something it needs, ask with a decision and stop. Comments others write on it reach you as they come. While you hold it, a comment you write on it reaches only whom it addresses: say by name or session id who a question is for. Before you finish, check each outcome asked for against the result. ${closing}`,
  )
}

/** What a run opens on for each of `tasks`, one text a task. A run that
 * starts, resumes or takes over reads the same.
 *
 * ```ts
 * import { opening } from '@yaks/session'
 *
 * // let [text] = await opening(graph, [task])
 * ```
 */
export let opening = async (g: Graph, tasks: Bundle[]): Promise<string[]> => {
  let said = await briefing(g, tasks)
  return await Promise.all(
    tasks.map(async (task, i) => {
      let holder = str(comp(task, 'claim').session)
      let brief = !!holder && task.entity.eid == briefTask(holder)
      return [await holding(g, task, brief), said[i]].filter(Boolean)
        .join('\n\n')
    }),
  )
}
