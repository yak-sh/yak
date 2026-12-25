// The space's work its Operator keeps in its own store, with the tools the
// packages declare for it: tasks and the questions the Operator asks
// (@yaks/task), and goals and the work that serves them (@yaks/goal). The
// Operator holds these tools as its store composes them
// (./operator-own.ts) and the connector lists the same
// declarations (@yaks/store/store-roster), so a task or a goal made through either is
// kept in one place, the space's Operator store.
//
// The connector also lists the sessions that work the space's tasks and the
// comments on them (@yaks/spawn, @yaks/session's `session_peek`, @yaks/kernel's
// `comment_new`): a session is asked of a provider a developer's machine lends, and that machine's runner
// takes it, runs it and hands it back (@yaks/spawn/machines). These are the
// person's own, called through the connector; of them the Operator holds
// `comment_new` alone, for what is found or asked on a task.
import type { Bundle, Comp } from '@yaks/graph'
import type { Options } from '@yaks/host'
import { goalDoc } from '@yaks/goal/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { sessionDoc } from '@yaks/session/vocab'
import { spawnDoc } from '@yaks/spawn/vocab'
import {
  keepSaid,
  type Outside,
  ranBy,
  saidFrom,
} from '@yaks/connector/person-said'
import { opened, type Requesting } from '@yaks/task/tools'
import { taskDoc } from '@yaks/task/vocab'
import { invoke, keeps } from '@yaks/tools'
import { refuse } from '@yaks/tools/arguments'
import type { CommandRef } from '@yaks/tools/errors'
import { type ToolDefinition, toolsIn } from '@yaks/vocab/tools'
import { caught } from '@yaks/workerd/defects'
import { type Reader, seenBy } from './operator-access.ts'
import { type Composed, requestOf } from './operator-own.ts'
import { workingRow } from './operator-working.ts'

/** The declarations of the work the Operator's store keeps. */
let workDocs = [taskDoc, goalDoc, spawnDoc, kernelDoc]

// Of @yaks/session's tools, the ones that follow a session the caller may
// read. The rest speak for a session, or work a machine's files.
let FOLLOWING = new Set(['session_peek', 'session_wait'])

let declared = (): ToolDefinition[] => [
  ...toolsIn(workDocs),
  ...toolsIn([sessionDoc]).filter((d) => FOLLOWING.has(d.name!)),
]

// A decision is the Operator's question to the person it works for: it asks
// with decision_new, and the person answers in their Updates, whose answer
// goes on into their conversation (./operator-updates.ts), or in their own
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

// The tools a machine calls, each held to the caller's own machine by the tool
// itself (@yaks/spawn/machines).
let MACHINE = new Set([
  'machine_register',
  'machine_remove',
  'session_take',
  'session_log',
])

/** The declarations the connector lists, and runs in the Operator's store. */
export let shared = (): ToolDefinition[] =>
  declared().filter((d) => !unlisted.has(d.name!))

/** Every name the work's packages declare. */
export let workNames: Set<string> = new Set(
  declared().map((d) => d.name!),
)

/**
 * One of the shared work tools, called through the connector by `reader`:
 * the store's composed tool (@yaks/host `over`), run as they read the store,
 * its answer applied there, and the applied bundles returned. A `request` is
 * kept as the reader's words in `talk`, the outside conversation the call came
 * from, whose transcript is not here. `lent` is what the host lends a package's
 * tools, by its name.
 */
export let working = async (
  store: Composed,
  reader: Reader,
  name: string,
  args: unknown,
  talk?: Outside,
  lent: Record<string, Options> = {},
): Promise<Bundle[]> => {
  let self = seenBy(store, reader)
  // A machine's tools scope their own reads and writes to the caller's
  // machine. Registering one needs its old identity when it has been retired,
  // and a run asked of it may be another member's, whose session the machine's
  // owner cannot read.
  let graph = MACHINE.has(name) ? store.g : self
  let requesting: Requesting = {
    ...requestOf(reader.person),
    ...talk
      ? {
        keep: async (words) => {
          let { entry } = await keepSaid(
            store.g,
            saidFrom(reader.person, { ...talk, words }),
          )
          return {
            entry,
            rows: [opened(entry)],
          }
        },
      }
      : {},
  }
  let tool = shared().some((d) => d.name == name)
    ? store.over({
      graph,
      with: {
        ...lent,
        '@yaks/task': requesting,
        // A session they start is theirs to read, as their conversations are.
        '@yaks/spawn': {
          ...lent['@yaks/spawn'],
          session: workingRow({ person: reader.person }),
        },
      },
    }).list()
      .find((
        t,
      ) => t.name == name)
    : undefined
  if (!tool) throw refuse('missing', `no Operator work tool ${name}`)
  // An agent asking for the person writes as itself (M-31958).
  let actor = { by: reader.actor ?? reader.person }
  // The store has a person's row only once its Operator has talked with them.
  // A write may name the person it is for (a task's assignee), and whose
  // comment starts a session is read off that row.
  if (
    !tool.readOnly && reader.person &&
    !(await store.g.get([reader.person], ['person']))[0]?.person
  ) {
    await store.g.apply([{ entity: { eid: reader.person }, person: {} }], {
      trusted: true,
    })
  }
  let call: Bundle = {
    entity: { eid: crypto.randomUUID() },
    call: { name, args, actor, person: reader.person },
    $actor: actor,
  }
  let out = await invoke(
    call,
    tool,
    graph,
    {
      report: (e) => caught(e, { request: 'operator work tool', tool: name }),
    },
    // An applied tool's answer is its caller's alone: the job a machine takes
    // holds the words of whoever asked for it. So are any tool's words about
    // this call, which is kept nowhere: stored, they would name no
    // conversation, and so be every member's to read.
    async (answer, state, kept) => {
      if (state != 'done' || !keeps(tool, state) || kept === false) {
        return answer
      }
      let words = (b: Bundle) =>
        (b.output as Comp | undefined)?.source == call.entity.eid
      // What a yak CLI call writes says which yak.sh session made it.
      let rows = answer.filter((b) => !words(b))
        .map((b) => b.edge || b.$delete ? b : { ...b, ...ranBy(talk?.run) })
      return [
        ...rows.length ? await self.apply(rows) : [],
        ...answer.filter(words),
      ]
    },
  )
  let refusal = out.find((b) => b.refusal)
  if (refusal) {
    let { code, commands = [] } = refusal.refusal as Comp
    throw refuse(String(code), {
      text: String((refusal.content as Comp | undefined)?.body),
      commands: commands as CommandRef[],
    })
  }
  return out
}

// What task_update and goal_update may change, and nothing beside it.
let PATCHES = new Set([
  'started',
  'completed',
  'cancelled',
  'snoozed',
  'accept',
  'blocked',
  'deadline',
  'low_risk',
  'filed',
  'doc',
  'goal',
])

/**
 * Patches to tasks and goals already in the store, written by `reader` through
 * the connector's graph_apply: the rows they see there and the components the
 * task and goal tools change, stamped as those tools' writes are. Anything
 * else refuses the whole batch. `check` rehearses it.
 */
export let patched = async (
  store: Composed,
  reader: Reader,
  bundles: Bundle[],
  check = false,
  talk?: Outside,
): Promise<Bundle[]> => {
  if (!reader.member) {
    throw refuse('access', 'Only a member who writes can change this work.')
  }
  let graph = seenBy(store, reader)
  let ids = bundles.map((b) => b.entity.eid)
  let at = await graph.address(ids)
  let rows = new Map(
    (await graph.get(ids.map((id) => at.get(id) ?? id), ['task', 'goal']))
      .map((b) => [b.entity.eid, b]),
  )
  for (let id of ids) {
    let row = rows.get(at.get(id) ?? id)
    if (!row?.task && !row?.goal) {
      throw refuse('missing', `${id} names no task or goal here.`)
    }
  }
  let other = [
    ...new Set(
      bundles.flatMap((b) =>
        Object.keys(b).filter((k) =>
          k != 'entity' && k != '$was' && k != '$actor' && !PATCHES.has(k)
        )
      ),
    ),
  ]
  if (other.length) {
    throw refuse(
      'arguments',
      `${other.join(', ')} can't be written on a task or goal here. ` +
        `graph_apply changes their ${[...PATCHES].join(', ')}. To drop a ` +
        'task, write cancelled; for anything else, ask the Operator with ' +
        'operator_chat.',
    )
  }
  let by = reader.actor ?? reader.person
  return await graph.apply(
    bundles.map((b) => ({ ...b, ...ranBy(talk?.run), $actor: { by } })),
    { check },
  )
}
