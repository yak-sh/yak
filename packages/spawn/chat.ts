// An agent started under a chat: `session_spawn` naming the session it reports
// to. It is a child of that session (@yaks/session `spawnChild`), so its report
// arrives there as any helper's does. Who may start work under a chat, which
// model answers, what a child starts with and which machines can be reached are
// the host's, lent as `Lent`. A host that lends nothing starts the child on its
// parent's own model, here.
import type { Comp, Eid, Graph } from '@yaks/graph'
import { addressed } from '@yaks/graph'
import { resolveReferences } from '@yaks/tools'
import { calledIn, type ChildLimits, spawnChild } from '@yaks/session'
import { CallError } from '@yaks/tools/errors'

/** Whether a report starts a turn in the chat, or is only kept there. */
export type Report = 'resume' | 'record'

/** A start under a chat, its chat already admitted. */
export type Under = {
  parent: Eid
  /** what the child's eid is derived from (@yaks/session `childOf`) */
  source: Eid
  /** the task it takes; without one, a task is made of `title` and `words` */
  task?: Eid
  words: string
  title: string
  model?: string
  report?: Report
}

/** What a host lends a start under a chat. */
export type Lent = {
  /** the whole graph a child is queued in, where the caller's is only what
   * they may read */
  graph?: () => Graph | Promise<Graph>
  /** the session `chat` names, refused where the caller may start nothing
   * under it */
  parent?: (chat: string) => Promise<Eid>
  /** what a child starts with */
  children?: () => ChildLimits | Promise<ChildLimits>
  /** what the child's own start carries for this caller */
  carries?: Comp
  /** the model that answers, given the one named */
  choose?: (model?: string) => Promise<string>
  /** the run started on the machine `at`, and where that is in words; or the
   * model a child here asks instead, where the work belongs here */
  machine?: (
    at: string,
    run: Under,
  ) => Promise<{ session: Eid; where: string } | { using: Comp }>
}

let str = (v: unknown): string => v == null ? '' : String(v).trim()

// Settled by the host for a child, so naming one here is refused, not dropped.
let HOSTED = ['provider', 'account', 'persona', 'work', 'force']

// What a start under a chat names, resolved as its caller reads the graph. A
// model is left as said: the host, or the provider asked, knows its names.
let NAMES = {
  inputSchema: {
    properties: {
      task: { type: 'string', ref: 'task' },
      project: { type: 'string', ref: 'project' },
      from: { type: 'array', items: { type: 'string', ref: 'memory' } },
    },
  },
}

/** Start an agent under `args.chat`, answering its session, the chat's, and
 * the words that say so. */
export let underChat = async (
  seen: Graph,
  asked: Comp,
  lent: Lent = {},
): Promise<{ session: Eid; parent: Eid; text: string }> => {
  let args = await resolveReferences(NAMES, asked, seen)
  let named = HOSTED.filter((k) => args[k] != null && args[k] !== false)
  if (named.length) {
    throw new CallError(
      named[0],
      `a run that reports to a chat takes no ${named.join(' or ')}: name a ` +
        'model, or leave chat out',
    )
  }
  let g = await lent.graph?.() ?? seen
  let chat = str(args.chat)
  let parent = await lent.parent?.(chat) ?? (await addressed(seen, [chat]))[0]
  // An outside agent's transcript is its own CLI's: no report is written there.
  if (
    !lent.parent &&
    !(await seen.get([parent], ['session', 'native']))[0]?.native
  ) {
    throw new CallError('chat', `not a session of the harness: ${chat}`)
  }
  let task = str(args.task) || undefined
  let title = str(args.title)
  let words = [args.body, args.instruction].map(str).filter(Boolean)
    .join('\n\n')
  if (task && (args.body != null || args.project != null)) {
    throw new CallError(
      'task',
      'name a task, or give a title, body and project to file one, not both',
    )
  }
  if (!task && !title && !words) {
    throw new CallError('task', 'name a task, or give a title to file one')
  }
  let model = str(args.model) || str(args.tier) || str(args.grade) || undefined
  let report = args.report as Report | undefined
  let source = crypto.randomUUID()
  let limits = await lent.children?.() ?? {}
  let at = str(args.machine)
  let where = '', routed = false, session: Eid | undefined
  if (at) {
    if (!lent.machine) {
      throw new CallError('machine', `no machine here answers as ${at}`)
    }
    let run = await lent.machine(at, {
      parent,
      source,
      task,
      words,
      title,
      model,
      report,
    })
    if ('using' in run) {
      routed = true
      limits = { ...limits, using: () => run.using }
    } else ({ session, where } = run)
  }
  if (!session) {
    let project = args.project
    let made = limits.briefTask
    let chosen = routed ? undefined : await lent.choose?.(model) ?? model
    session = await spawnChild(
      g,
      parent,
      {
        ...lent.carries,
        ...task ? { task } : {},
        ...words || !task ? { prompt: words || title } : {},
        ...title ? { title } : {},
        ...chosen ? { model: chosen } : {},
        ...args.effort ? { effort: args.effort } : {},
        ...report ? { report } : {},
        ...args.from ? { from: args.from } : {},
        ...args.alert ? { alert: args.alert } : {},
        ...args.limit ? { limit: args.limit } : {},
      },
      project
        ? {
          ...limits,
          briefTask: async (of) => ({
            ...await made?.(of),
            filed: { project },
          }),
        }
        : limits,
      source,
    )
    // The chat takes up the report when it comes, however long ago it closed.
    if (report != 'record' && g.vocab.comp('completed')) {
      await g.apply([{ entity: { eid: parent }, completed: null }], {
        trusted: true,
      })
    }
  }
  let [row] = await g.get([session], ['session'])
  return {
    session,
    parent,
    text: `Helper ${row ? calledIn(g, row) : session} started${where}. ${
      report == 'record'
        ? 'Its report will appear in Activity.'
        : `Its report goes to chat ${parent}.`
    }`,
  }
}
