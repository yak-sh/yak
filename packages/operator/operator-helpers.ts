// Outside helpers belong to a caller-owned chat, never the person's main
// thread. Questions for the person cross that boundary as passive notices.
//
// A helper runs in yaks.app's sandbox, or on its person's own machine, the
// one a space's tunnel goes to (`machine`, as `mcp_server.machine` names
// one). Either way it is a child session of the chat, so its report reaches
// the chat as every helper's does (@yaks/session `deliverChild`). On a
// machine nothing here runs it (./operator-machine-helper.ts).
import { type Asker, workingAt } from './operator-working.ts'
import { line } from '@yaks/query'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import {
  briefing,
  type ChildLimits,
  noticeParent,
  raiseNotice,
  sessionTools,
  taskRow,
  type Tool,
  type ToolContext,
} from '@yaks/session'
import { defect } from '@yaks/workerd/defects'
import { owns } from './operator-access.ts'
import { HANDOFF } from './operator-handoff.ts'
import { helperFamily, usingFamily } from './operator-model.ts'
import { appRecap } from './operator-replies.ts'
import { rootAt } from './operator-root.ts'
import { cameBy } from './operator-source.ts'
import type { OperatorStore } from './operator-store.ts'
import type { Lent } from '@yaks/spawn/chat'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import type { Space } from '@yaks/platform/directory-types'

/** What the host's Operator gives a helper it starts: its store, the model
 * for a name (refused where no provider lists it), the design route, the
 * person's machine, and what every child starts with. */
export type Helping = {
  store: OperatorStore
  choose: (
    held: Asker,
    space: Space,
    model?: string,
  ) => Promise<{ provider: string; model: string }>
  design: (
    session: string,
    source: string,
    text: string,
  ) => Promise<Comp | undefined>
  machine: (
    held: Asker,
    space: Space,
    session: string,
  ) => Promise<typeof fetch | null>
  children: ChildLimits
}

/** The caller's private chat that `open` names, by its task or its session:
 * refused where it is not theirs, is their main conversation, or is no private
 * chat. */
export let helperParent = async (
  store: OperatorStore,
  who: { person: string; space: string },
  open: string,
): Promise<string> => {
  if (!open || !await owns(store, open, who)) {
    throw refuse(
      'missing',
      refusalWords(
        'That chat is missing. Open one with ',
        commandRef('operator_chat'),
        ', and name the task or session it returns.',
      ),
    )
  }
  let row: Bundle | undefined = (await store.g.get([open]))[0]
  if (row?.task) {
    // Containment points from the task to its session.
    let links = await store.g.read(line`.contains&.edge.from=${open}`)
    let sessions = await store.g.get(
      links.map((b) => String((b.edge as Comp).to)),
    )
    row = sessions.filter((b) => b.session).sort((a, b) =>
      String((a.created as Comp)?.at).localeCompare(
        String((b.created as Comp)?.at),
      )
    ).at(-1)
  }
  let link = row?.spawned as Comp | undefined
  if (!row?.session || !link?.notice || link.quiet == null) {
    if (row?.entity.eid == await rootAt(store, who.space, who.person)) {
      throw refuse(
        'arguments',
        refusalWords(
          'That is your main conversation, which no helper reports to. A ' +
            'helper reports to a chat opened with ',
          commandRef('operator_chat'),
          ': name the task or session it returns.',
        ),
      )
    }
    throw refuse(
      'arguments',
      refusalWords(
        'Name the task or session returned by ',
        commandRef('operator_chat'),
        '.',
      ),
    )
  }
  return row.entity.eid
}

/** What `session_spawn` is lent for `held` in `space` (@yaks/spawn/chat): the
 * private chats they may start work under, the Operator's model for a name,
 * what each child starts with, and their own machine. The Operator is made only
 * once a run asks for it. */
export let helpersFor = (
  work: () => Promise<Helping>,
  held: Asker,
  space: Space,
): Lent => ({
  graph: async () => (await work()).store.g,
  parent: async (chat) => {
    let { store } = await work()
    let parent = await helperParent(store, { ...held, space: space.eid }, chat)
    // The same person may have used the admin door earlier; a connector
    // helper must not borrow that authority from an older chat.
    if (
      (await workingAt(store.g, parent))?.administrative &&
      !held.administrative
    ) {
      throw refuse(
        'access',
        'Start a chat with your current permissions first.',
      )
    }
    return parent
  },
  children: async () => (await work()).children,
  ...held.withholds ? { carries: { withholds: held.withholds } } : {},
  choose: async (model) =>
    (await (await work()).choose(held, space, model)).model,
  machine: async (at, run) => {
    let { store, design, machine, children } = await work()
    let { parent, source, model, report } = run
    let mine = at == space.slug
    let reached = mine && await machine(held, space, parent)
    if (!reached) {
      throw refuse(
        'access',
        `No machine of yours answers through ${at}'s tunnel for this Operator: ${
          mine
            ? `${at} has no tunnel, or its machine runs helpers only for the platform's admin`
            : `name ${space.slug}, whose tunnel goes to your machine`
        }, or omit machine for yaks.app's sandbox.`,
      )
    }
    let seen = await children.sight?.(parent) ?? store.g
    let task = run.task ? await taskRow(seen, run.task) : undefined
    let words = [
      ...task
        // The title crosses beside the words.
        ? await briefing(seen, [{
          ...task,
          doc: { ...task.doc as Comp, title: undefined },
        }])
        : [],
      run.words,
    ].filter(Boolean).join('\n\n')
    let title = run.title ||
      String((task?.doc as Comp | undefined)?.title ?? '')
    let using = await design(parent, source, words || title)
    if (using) return { using }
    let { helperOnMachine } = await import('./operator-machine-helper.ts')
    let { session, names } = await helperOnMachine(store, reached, {
      brief: words || title,
      title,
      task: task?.entity.eid,
      made: await children.briefTask?.(parent),
      ...model ? { model } : {},
      report,
      space: space.eid,
      parent,
      scope: await workingAt(store.g, parent),
    })
    return { session, where: ` on your machine as ${names}` }
  },
})

/** `helper_spawn`'s arguments as `session_spawn` takes them. A caller that
 * learned it earlier names its chat as `task` and sends a `brief`, which
 * becomes the body of a task made for it. */
export let helperAsked = (args: Comp): Comp => {
  let { brief: said, chat: named, task: about, ...rest } = args
  let brief = typeof said == 'string' ? said.trim() : ''
  let chat = named ?? (brief ? about : undefined)
  if (!chat) {
    throw refuse(
      'arguments',
      refusalWords(
        'Name the chat the helper reports to: the task or session returned by ',
        commandRef('operator_chat'),
        ', as chat.',
      ),
    )
  }
  let task = named != null ? about : undefined
  if (!task && !brief) throw refuse('arguments', 'Name the task to start.')
  return {
    ...rest,
    chat,
    ...task ? { task } : {},
    ...brief ? { [task ? 'instruction' : 'body']: brief } : {},
  }
}

/** Tell the conversation above a helper, passively, that the helper asked the
 * person `question`. */
export let questionNotice = async (
  store: OperatorStore,
  context: ToolContext | undefined,
  question: string,
): Promise<void> => {
  if (
    !context || await noticeParent(store.g, context.session) == context.session
  ) return
  await store.g.apply(
    await raiseNotice(
      store.g,
      context.session,
      `Needs you, from helper/chat ${context.session}:\n${question}\nThe choices are in your Updates.`,
      derivedEid(`operator-question:${context.call.entity.eid}`),
    ),
    { trusted: true },
  )
}

/** The tool that starts a helper, on a model family it may name, and the
 * limits every helper of the Operator starts under. */
export let consultingOf = (
  g: Graph,
  { using, topic, sight }: {
    /** the store as a session's person reads it */
    sight: NonNullable<ChildLimits['sight']>
    using: NonNullable<ChildLimits['using']>
    /** how the tool describes the topic a helper consults */
    topic: Record<string, unknown>
  },
): { children: ChildLimits; consulting: Tool } => {
  let children: ChildLimits = {
    forkLatest: true,
    // Its people are never shown dollars.
    spendAlerts: false,
    // A handoff's report goes back to the Operator that asked.
    owed: (input) => cameBy(input).name == HANDOFF,
    forkRecap: (request, visible) =>
      appRecap(g, request, visible).catch((error) => {
        defect(error, {
          request: 'operator app recap',
          input: request.entity.eid,
        })
        return undefined
      }),
    using,
    sight,
    // A task made from a helper's words is its person's, as the words were.
    briefTask: async (parent) => ({
      operator_item: { person: (await workingAt(g, parent))?.person ?? null },
    }),
  }
  let helper = (limits: ChildLimits) =>
    sessionTools(g, { ...limits, childProperties: { topic } })
      .find((t) => t.name == 'spawn')!
  let spawn = helper(children)
  let consulting: Tool = {
    ...spawn,
    description:
      "Start a fresh helper on a task, when the conversation is very long, the work needs a different model, or you are already in a fork and a separate part needs a clean start. The helper is given the task and nothing else of this conversation: make it with task_new, or pick one that's open, and say there what done looks like, with the person's own words. Several helpers are several tasks, with requires where one waits for another. A follow-up is a comment on the task (comment_new), which reaches the running helper. Its report is kept on the task and comes back here by itself. To consult an app or space oracle, supply the space/app slug, space slug or #id as topic, and a task whose body is the question.",
    parameters: {
      ...spawn.parameters,
      properties: {
        ...spawn.parameters.properties as Record<string, unknown>,
        model: {
          type: 'string',
          description: 'a model family, such as luna or haiku',
        },
      },
    },
    run: async (args, context) => {
      let family = helperFamily(args.model)
      if (!family) return spawn.run(args, context)
      let routed = await usingFamily(g, family)
      return helper({
        ...children,
        using: (using) => ({ ...using, ...routed }),
      }).run(args, context)
    },
  }
  return { children, consulting }
}
