// What finished work cost, in a line: the model that did it and its dollars at
// list price, said wherever a session's end is told (./finished.ts,
// ./children.ts, ./child-notice.ts) and where Claude Code tells a session one
// of its own subagents ended (./routes.ts). Nothing is stored: each line sums
// the `cost` on the sessions' entries as it is written, so it says what the
// session has cost so far when a later turn ends again.
import { spent } from '@yaks/text/money'
import { labelOf } from '@yaks/model'
import { line } from '@yaks/query'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { calledIn } from './child-notice.ts'
import { takers, WORKED } from './lease.ts'
import { briefTask } from './opening.ts'
import { belowOf } from './tree-meter.ts'
import { sessionEid } from './who.ts'

let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp
let sum = (ns: Iterable<number>) => [...ns].reduce((a, b) => a + b, 0)
let sessions = (n: number) => `${n} session${n == 1 ? '' : 's'}`

// How many sessions one read asks after (./tree-meter.ts `ARMS`).
let PAGE = 64

type Cost = { dollars: number; models: Map<Eid, number> }

// What each of these sessions cost, and on which models. One whose entries
// record no cost is left out: unknown is not free.
let costs = async (g: Graph, ids: Eid[]): Promise<Map<Eid, Cost>> => {
  let out = new Map<Eid, Cost>()
  if (!g.vocab.comp('cost')) return out
  for (let i = 0; i < ids.length; i += PAGE) {
    let rows = await g.read(
      line`.entry.session=${
        ids.slice(i, i + PAGE)
      }&.cost&.fields=entry.session,cost.dollars,ask.served,ask.to,using.model`,
    )
    for (let b of rows) {
      let dollars = comp(b, 'cost').dollars
      if (typeof dollars != 'number') continue
      let session = String(comp(b, 'entry').session)
      let at = out.get(session) ?? { dollars: 0, models: new Map() }
      out.set(session, at)
      at.dollars += dollars
      let model = comp(b, 'ask').served ?? comp(b, 'ask').to ??
        comp(b, 'using').model
      if (!model) continue
      let eid = String(model)
      at.models.set(eid, (at.models.get(eid) ?? 0) + dollars)
    }
  }
  return out
}

// The models by name, the one that cost the most first.
let named = async (g: Graph, models: Map<Eid, number>): Promise<string> => {
  let ids = [...models].sort((a, b) => b[1] - a[1]).map(([eid]) => eid)
  let rows = new Map(
    (ids.length ? await g.get(ids, ['model']) : []).map((b) => [
      b.entity.eid,
      b,
    ]),
  )
  let names = ids.map((eid) =>
    labelOf(rows.get(eid)?.model as Comp | undefined)
  )
    .filter(Boolean)
  return [...new Set(names)].join(' and ')
}

// The tasks each of these sessions was given or took, leaving out the one made
// from the words it was sent, which is a part of its starter's work.
let tasksOf = async (g: Graph, ids: Eid[]): Promise<Map<Eid, Set<Eid>>> => {
  let out = new Map<Eid, Set<Eid>>(ids.map((s) => [s, new Set()]))
  let add = (session: unknown, task: unknown) => {
    let s = String(session)
    if (task && task != briefTask(s)) out.get(s)?.add(String(task))
  }
  for (let i = 0; i < ids.length; i += PAGE) {
    let some = ids.slice(i, i + PAGE)
    if (g.vocab.prop('session', 'task')) {
      let rows = await g.read(
        line`.entity.eid=${some}&.session.task&.fields=entity.eid,session.task`,
      )
      for (let b of rows) add(b.entity.eid, comp(b, 'session').task)
    }
    if (!g.vocab.comp(WORKED)) continue
    let edges = await g.read(
      line`.${WORKED}&.edge.from=${some}&.fields=edge.from,edge.to`,
    )
    for (let b of edges) add(comp(b, 'edge').from, comp(b, 'edge').to)
  }
  return out
}

/**
 * What a task has cost: every session that worked it, and what those started,
 * less any that worked a task of its own. A session that worked several tasks
 * counts an equal share toward each, as the spend tally splits it, and an
 * operator's session, which works on everything, is left out.
 */
export let taskCost = async (
  g: Graph,
  task: Eid,
): Promise<{ dollars: number; sessions: number }> => {
  let assigned = g.vocab.prop('session', 'task')
    ? await g.read(line`.session.task=${task}&.fields=entity.eid`)
    : []
  let ids = [
    ...new Set([
      ...assigned.map((b) => b.entity.eid),
      ...await takers(g, [task]),
    ]),
  ]
  // Only the stored mark: a session read whole computes its status.
  let roots = (ids.length
    ? await g.read(
      line`.entity.eid=${ids}&.session&.fields=entity.eid,session.operator`,
    )
    : [])
    .filter((b) => comp(b, 'session').operator != true)
    .map((b) => b.entity.eid)
  let below = await Promise.all(roots.map((s) => belowOf(g, s)))
  let tasks = await tasksOf(g, [
    ...new Set([...roots, ...below.flatMap((m) => [...m.keys()])]),
  ])
  // Each session counted, with its share.
  let share = new Map<Eid, number>(
    roots.map((s) => [s, 1 / Math.max(1, tasks.get(s)!.size)]),
  )
  roots.forEach((root, i) => {
    let kept = new Set([root])
    for (let [s, up] of below[i]) {
      if (share.has(s) || !kept.has(up) || tasks.get(s)!.size) continue
      kept.add(s)
      share.set(s, share.get(root)!)
    }
  })
  let cost = await costs(g, [...share.keys()])
  return {
    dollars: sum([...cost].map(([s, c]) => c.dollars * share.get(s)!)),
    sessions: cost.size,
  }
}

/**
 * What a session cost, said: "Finished on Haiku 5.5 for 3¢", what it cost with
 * the sessions it started, and what `task` has cost where others worked it
 * too. Empty where its entries record no cost.
 *
 * ```ts
 * import { costLine } from '@yaks/session'
 *
 * // await costLine(graph, session, { task })
 * ```
 */
export let costLine = async (
  g: Graph,
  session: Eid,
  { task, status = 'settled' }: { task?: Eid; status?: string } = {},
): Promise<string> => {
  if (!g.vocab.comp('cost')) return ''
  let below = [...(await belowOf(g, session)).keys()]
  let cost = await costs(g, [session, ...below])
  let own = cost.get(session)
  if (!own) return ''
  let on = await named(g, own.models)
  let others = cost.size - 1
  let all = sum([...cost.values()].map((c) => c.dollars))
  let said =
    `${['failed', 'stopped'].includes(status) ? 'Ran' : 'Finished'}${
      on && ` on ${on}`
    } for ${spent(own.dollars)}` +
    (others ? `, ${spent(all)} with the ${sessions(others)} it started.` : '.')
  if (!task) return said
  let whole = await taskCost(g, task)
  if (whole.sessions < 2) return said
  let [row] = await g.get([task], [])
  return `${said} ${row ? calledIn(g, row) : task} has cost ${
    spent(whole.dollars)
  } over ${sessions(whole.sessions)}.`
}

// The subagents a Claude Code hook event says ended: those a background
// task's notification names, or the one an Agent call answered for.
let endedIn = (event: Record<string, unknown>): string[] => {
  if (event.hook_event_name == 'UserPromptSubmit') {
    let words = String(event.prompt ?? '')
    return /^\s*<task-notification>/.test(words)
      ? [...words.matchAll(/<task-id>([^<]+)<\/task-id>/g)].map((m) => m[1])
      : []
  }
  let got = event.tool_response as Record<string, unknown> | undefined
  return event.hook_event_name == 'PostToolUse' &&
      got?.status == 'completed' && typeof got.agentId == 'string'
    ? [got.agentId]
    : []
}

/**
 * What the subagents a Claude Code hook event says ended cost, a line each.
 * `read` brings a subagent's transcript up to date first, since its last
 * request was written a moment ago. A background command is no session, and
 * says nothing.
 */
export let agentCosts = async (
  g: Graph,
  event: Record<string, unknown>,
  read: (session: Eid) => Promise<void> = () => Promise.resolve(),
): Promise<string> => {
  let parent = event.session_id
  if (typeof parent != 'string' || !parent) return ''
  let lines: string[] = []
  for (let id of new Set(endedIn(event))) {
    let eid = sessionEid(id, parent)
    let [row] = await g.get([eid], [])
    if (!row) continue
    await read(eid)
    let said = await costLine(g, eid)
    if (said) lines.push(`Subagent ${calledIn(g, row)}: ${said}`)
  }
  return lines.join('\n')
}
