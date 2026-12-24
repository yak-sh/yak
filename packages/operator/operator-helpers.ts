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
  calledIn,
  type ChildLimits,
  noticeParent,
  raiseNotice,
  sessionTools,
  spawnChild,
  taskRow,
  type Tool,
  type ToolContext,
} from '@yaks/session'
import { defect } from '@yaks/workerd/defects'
import { owns } from './operator-access.ts'
import { helperFamily, usingFamily } from './operator-model.ts'
import { appRecap } from './operator-replies.ts'
import type { OperatorStore } from './operator-store.ts'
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
 * refused where it is not theirs, or is no private chat. */
export let helperParent = async (
  store: OperatorStore,
  who: { person: string; space: string },
  open: string,
): Promise<string> => {
  if (!open || !await owns(store, open, who)) {
    throw refuse('missing', 'That chat is missing.')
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

/** A helper started under the caller's private chat (`helperParent`) on the
 * task `args.task`, with the model `args.model` names or the Operator's own
 * (`choose`), hosted as every Operator's helpers are unless `args.machine`
 * names a machine (`children`), answered at once; its report is kept on the
 * task and reaches the chat as the session tools' helpers' do (@yaks/session
 * `spawnChild`). A caller that learned the tool earlier names its chat as
 * `task` and sends a `brief`, which becomes the body of a task made for it. */
export let spawnHelper = async (
  { store, choose, design, machine, children }: Helping,
  held: Asker,
  space: Space,
  args: Record<string, unknown>,
): Promise<{ session: string; parent: string; text: string }> => {
  let brief = typeof args.brief == 'string' ? args.brief.trim() : ''
  let chat = args.chat ?? (brief ? args.task : undefined)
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
  let parent = await helperParent(
    store,
    { ...held, space: space.eid },
    String(chat),
  )
  // The work it names, which is the chat itself only for an older caller.
  let work = args.chat != null && args.task != null
    ? String(args.task)
    : undefined
  if (!work && !brief) throw refuse('arguments', 'Name the task to start.')
  let scope = await workingAt(store.g, parent)
  // The same person may have used the admin door earlier; a connector
  // helper must not borrow that authority from an older chat.
  if (
    scope?.administrative &&
    !held.administrative
  ) {
    throw refuse('access', 'Start a chat with your current permissions first.')
  }
  let title = typeof args.title == 'string' ? args.title.trim() : ''
  let model = typeof args.model == 'string' ? args.model : undefined
  let at = typeof args.machine == 'string' ? args.machine.trim() : ''
  let report = args.report == 'resume'
    ? 'resume' as const
    : args.report == 'record'
    ? 'record' as const
    : undefined
  let source = crypto.randomUUID()
  let routed: Comp | undefined
  if (at) {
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
    let task = work ? await taskRow(seen, work) : undefined
    let words = [
      ...task
        // The title crosses beside the words.
        ? await briefing(seen, [{
          ...task,
          doc: { ...task.doc as Comp, title: undefined },
        }])
        : [],
      brief,
    ].filter(Boolean).join('\n\n')
    title ||= String((task?.doc as Comp | undefined)?.title ?? '')
    routed = await design(parent, source, words || title)
    if (!routed) {
      let { helperOnMachine } = await import(
        './operator-machine-helper.ts'
      )
      let run = await helperOnMachine(store, reached, {
        brief: words || title,
        title,
        task: task?.entity.eid,
        made: await children.briefTask?.(parent),
        ...model ? { model } : {},
        report,
        space: space.eid,
        parent,
        scope,
      })
      return await started(
        store,
        parent,
        run.session,
        report,
        ` on your machine as ${run.names}`,
      )
    }
  }
  let selected = routed ? undefined : await choose(held, space, model)
  let session = await spawnChild(
    store.g,
    parent,
    {
      ...work ? { task: work } : {},
      ...brief ? { prompt: brief } : {},
      ...selected ? { model: selected.model } : {},
      ...title ? { title } : {},
      ...report ? { report } : {},
      ...held.withholds ? { withholds: held.withholds } : {},
    },
    routed ? { ...children, using: () => routed } : children,
    source,
  )
  // The chat takes up the report when it comes, however long ago it closed.
  if (report != 'record') {
    await store.g.apply([{ entity: { eid: parent }, completed: null }], {
      trusted: true,
    })
  }
  return await started(store, parent, session, report)
}

// What starting a helper answers: it, named as its report will name it, and
// where that report goes.
let started = async (
  store: OperatorStore,
  parent: string,
  session: string,
  report?: 'resume' | 'record',
  where = '',
) => ({
  session,
  parent,
  text: `Helper ${await called(store, session)} started${where}. ${
    report == 'record'
      ? 'Its report will appear in Activity.'
      : `Its report goes to chat ${parent}.`
  }`,
})

// A helper as its report will name it (@yaks/session `calledIn`).
let called = async (store: OperatorStore, session: string) => {
  let [row] = await store.g.get([session], ['session'])
  return row ? calledIn(store.g, row) : session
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
