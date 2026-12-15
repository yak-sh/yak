// The space's work its Operator keeps in its own store, with the tools the
// packages declare for it: tasks and the questions the Operator asks
// (@yaks/task), and goals and the work that serves them (@yaks/goal). The
// Operator holds these tools as its store composes them
// (@yaks/platform/operator-own) and the connector lists the same
// declarations (package-tools.ts), so a task or a goal made through either is
// kept in one place, the space's Operator store.
//
// The connector also lists the sessions that work the space's tasks and the
// comments on them (@yaks/spawn, @yaks/kernel's `comment_new`): a session is
// asked of a provider a developer's machine lends, and that machine's runner
// takes it, runs it and hands it back (@yaks/spawn/machines). These are the
// person's own, called through the connector; the Operator holds none of
// them.
import type { Bundle, Comp, Graph, NamedTool } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import type { Meta } from '@yaks/sqlite'
import { invoke } from '@yaks/tools'
import { ownerOf, type Reader, seenBy } from '@yaks/platform/operator-access'
import { caught } from '@yaks/workerd/defects'
import { refuse } from '@yaks/tools/arguments'
import { toolsIn } from '@yaks/vocab/tools'
import { taskDoc } from '@yaks/task/vocab'
import { taskText } from '@yaks/task/text'
import { runs as taskRuns } from '@yaks/task/tools'
import { goalDoc } from '@yaks/goal/vocab'
import { runs as goalRuns } from '@yaks/goal/tools'
import { spawnDoc } from '@yaks/spawn/vocab'
import { runs as spawnRuns } from '@yaks/spawn/tools'
import { kernelDoc } from '@yaks/kernel/vocab'
import { runs as commentRuns } from '@yaks/kernel/tools'
import { derivedEid, minted } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { conversationTask, taskWord } from '@yaks/platform/task-rows'
import { writes } from '@yaks/member'
import type { Held } from './build-door.ts'
import type { OperatorStore } from '@yaks/platform/operator-store'
import { receive } from './operator-channels.ts'

/** The declarations of the work the Operator's store keeps. */
export let workDocs = [taskDoc, goalDoc, spawnDoc, kernelDoc]

// A decision is the Operator's question to the person it works for: it asks
// with decision_new, and the person answers in their Updates, whose answer
// goes on into their conversation (@yaks/platform/operator-updates), or in their own
// words to it, which it records as theirs (operator-relay.ts
// `decisionRelay`). So the Operator never answers one itself, and the
// connector, whose caller is that person, offers neither half. A choice the
// Operator made itself, it keeps as a decision already made
// (`decision_record`), answered as its own and asked of nobody: the
// connector offers that neither, since its caller's choices are the person's.
//
// A wait holds its request open until a run ends, and a Worker answers at
// once: `session_peek` says where a run stands.
let unlisted = new Set([
  'decision_new',
  'decision_answer',
  'decision_record',
  'session_wait',
])

// Every work tool the connector runs in the Operator's store: its tasks and
// goals, and the sessions and comments on them.
let all = (): NamedTool[] => [
  ...loadTools([taskDoc], taskRuns()),
  ...loadTools([goalDoc], goalRuns()),
  ...loadTools([spawnDoc], spawnRuns()),
  ...loadTools([kernelDoc], commentRuns()),
]

/** The declarations the connector lists, and runs in the Operator's store. */
export let shared = () =>
  toolsIn(workDocs).filter((d) => !unlisted.has(d.name!))

/** Every name the work's packages declare. */
export let workNames: Set<string> = new Set(
  toolsIn(workDocs).map((d) => d.name!),
)

/**
 * One of the shared work tools, called through the connector by `reader`:
 * run in the Operator's store as they read it, its answer applied there, and
 * the applied bundles returned.
 */
export let working = async (
  store: { g: Graph; marks?: Pick<Meta, 'get'> },
  reader: Reader,
  name: string,
  args: unknown,
): Promise<Bundle[]> => {
  let tool = shared().some((d) => d.name == name)
    ? all().find((t) => t.name == name)
    : undefined
  if (!tool) throw refuse('missing', `no Operator work tool ${name}`)
  let self = seenBy(store, reader)
  // Registration tools scope their own reads and writes to the caller's
  // machine. They also need its old identity when it has been retired.
  let graph = name == 'machine_register' || name == 'machine_remove'
    ? store.g
    : self
  // An agent asking for the person writes as itself (M-31958).
  let actor = { by: reader.actor ?? reader.person }
  let out = await invoke(
    {
      entity: { eid: crypto.randomUUID() },
      call: { name, args, actor, person: reader.person },
      $actor: actor,
    },
    tool,
    graph,
    {
      report: (e) => caught(e, { request: 'operator work tool', tool: name }),
    },
    (answer, state, keeps) =>
      !tool.readOnly && state == 'done' && keeps !== false
        ? self.apply(answer)
        : answer,
  )
  let refusal = out.find((b) => b.refusal)
  if (refusal) {
    throw refuse(
      String((refusal.refusal as Comp).code),
      String((refusal.content as Comp | undefined)?.body),
    )
  }
  return out
}

let OPEN_WORK =
  line`.task.status=open,wip&(!decision|!decided)&.fields=doc.title,task.status,decision.question,blocked.on,filed`

let conversationTasks = (links: Bundle[]) =>
  new Set(links.flatMap((link) => {
    let { from, to } = link.edge as { from: string; to: string }
    return from == conversationTask(to) ? [from] : []
  }))

let detailOf = async (store: OperatorStore, who: Held, item: string) => {
  if (!minted(item)) return null
  let reader = { person: who.person, member: true }
  let graph = seenBy(store, reader)
  let [row] = await graph.get([item], [
    'task',
    'doc',
    'filed',
    'decision',
    'decided',
    'goal',
    'blocked',
    'completed',
    'cancelled',
    'memory',
    'entry',
    'content',
    'comment',
    'created',
    'prompt',
    'notice',
  ])
  if (!row) return null
  if (
    (row.task || row.entry) && (await ownerOf(store, item))?.channel == 'error'
  ) return null
  if (row.memory || row.entry || row.comment) {
    if (!writes(who.role) || row.prompt || row.notice) return null
  }
  if (!row.task) return { row: (await store.readable([row]))[0] }
  if ((row.created as Comp | undefined)?.by != who.person) {
    let links = await store.g.read(
      line`.contains&.edge.from=${item}&.fields=edge.from,edge.to`,
    )
    if (conversationTasks(links).has(item)) return null
  }
  let [request] = await graph.read(
    line`.operator_request.task=${item}&.operator_request.person=${who.person}&.fields=entity.eid&.limit=1`,
  )
  let [answer] = request && !writes(who.role)
    ? await graph.read(
      line`.operator_answer.request=${request.entity.eid}&.fields=operator_answer.text&.order=-created.at&.limit=1`,
    )
    : []
  return {
    row: (await store.readable([row]))[0],
    conversation: request && {
      request: request.entity.eid,
      answer: (answer?.operator_answer as Comp | undefined)?.text,
    },
  }
}

let addFromPage = async (store: OperatorStore, who: Held, given: unknown) => {
  let form = given as { id?: unknown; title?: unknown }
  let id = taskWord(form?.id)
  let text = taskWord(form?.title)
  if (!id || !minted(id) || !text?.trim()) {
    throw refuse('arguments', 'Enter what needs doing.')
  }
  if (who.administrative) throw refuse('access', 'Use your seat to add a task.')
  let { space, person } = who
  let request = derivedEid(
    'tasks-page|' + JSON.stringify([space, person, id, text.trim()]),
  )
  let task = derivedEid(`tasks-page-task|${request}`)
  let doc = taskText(text)
  await receive(
    store,
    { space, person, channel: 'chat', task, about: task },
    text,
    {
      id: request,
      title: doc.title,
      first: [{
        entity: { eid: task },
        task: {},
        doc,
        filed: { project: space },
        $actor: { by: person },
      }],
    },
  )
  return { request, task }
}

export let tasksFromPage = async (
  store: OperatorStore,
  who: Held,
  { item, add }: Record<string, unknown>,
  armed: () => Promise<void> | undefined,
) => {
  if (add) {
    let filed = await addFromPage(store, who, add)
    await armed()
    return filed
  }
  if (typeof item == 'string') return detailOf(store, who, item)
  let graph = seenBy(store, { person: who.person, member: true })
  let [tasks, goals, links, repairs] = await Promise.all([
    graph.read(OPEN_WORK),
    graph.read(line`.goal ?doc`),
    // A private conversation can have an older task anchor with no owner mark.
    store.g.read(
      line`.contains&.edge.to.operator_session&.fields=edge.from,edge.to`,
    ),
    store.g.read(
      line`.contains&.edge.to.operator_session.channel=error&.fields=edge.from`,
    ),
  ])
  let conversations = conversationTasks(links)
  for (let link of repairs) conversations.add(String((link.edge as Comp).from))
  return [
    ...goals,
    ...tasks.filter((task) => !conversations.has(task.entity.eid)),
  ]
}
