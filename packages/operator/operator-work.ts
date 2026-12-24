// The space's work its Operator keeps in its own store, with the tools the
// packages declare for it: tasks and the questions the Operator asks
// (@yaks/task), and goals and the work that serves them (@yaks/goal). The
// Operator holds these tools as its store composes them
// (./operator-own.ts) and the connector lists the same
// declarations (@yaks/platform/store-roster), so a task or a goal made through either is
// kept in one place, the space's Operator store.
//
// The connector also lists the sessions that work the space's tasks and the
// comments on them (@yaks/spawn, @yaks/kernel's `comment_new`): a session is
// asked of a provider a developer's machine lends, and that machine's runner
// takes it, runs it and hands it back (@yaks/spawn/machines). These are the
// person's own, called through the connector; of them the Operator holds
// `comment_new` alone, for what is found or asked on a task.
import type { Bundle, Comp } from '@yaks/graph'
import { goalDoc } from '@yaks/goal/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { spawnDoc } from '@yaks/spawn/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { invoke } from '@yaks/tools'
import { refuse } from '@yaks/tools/arguments'
import { type ToolDefinition, toolsIn } from '@yaks/vocab/tools'
import { caught } from '@yaks/workerd/defects'
import { type Reader, seenBy } from './operator-access.ts'
import type { Composed } from './operator-own.ts'

/** The declarations of the work the Operator's store keeps. */
let workDocs = [taskDoc, goalDoc, spawnDoc, kernelDoc]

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

// The request a task came from, in the person's words. An assistant outside
// yaks.app is the only place they exist, so its task tools take them; the
// connector keeps them as the person's entry, which the task cites
// (./app-working.ts `tasked`), and the store's own tool never sees them.
let REQUEST = {
  type: 'string',
  description:
    "The person's request this task came from, verbatim, never your summary. Kept as their words on the task, where whoever can open it reads them.",
}
let requesting = new Set(['task_new', 'task_update'])

/** The declarations the connector lists, and runs in the Operator's store. */
export let shared = (): ToolDefinition[] =>
  toolsIn(workDocs).filter((d) => !unlisted.has(d.name!)).map((d) =>
    requesting.has(d.name!)
      ? {
        ...d,
        inputSchema: {
          ...d.inputSchema,
          properties: {
            ...d.inputSchema?.properties as Record<string, unknown>,
            request: REQUEST,
          },
        },
      }
      : d
  )

/** Every name the work's packages declare. */
export let workNames: Set<string> = new Set(
  toolsIn(workDocs).map((d) => d.name!),
)

/**
 * One of the shared work tools, called through the connector by `reader`:
 * the store's composed tool (@yaks/host `over`), run as they read the store,
 * its answer applied there, and the applied bundles returned.
 */
export let working = async (
  store: Composed,
  reader: Reader,
  name: string,
  args: unknown,
): Promise<Bundle[]> => {
  let self = seenBy(store, reader)
  // Registration tools scope their own reads and writes to the caller's
  // machine. They also need its old identity when it has been retired.
  let graph = name == 'machine_register' || name == 'machine_remove'
    ? store.g
    : self
  let tool = shared().some((d) => d.name == name)
    ? store.over({ graph }).list().find((t) => t.name == name)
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
