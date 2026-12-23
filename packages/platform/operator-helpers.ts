// Outside helpers belong to a caller-owned chat, never the person's main
// thread. Questions for the person cross that boundary as passive notices.
//
// A helper runs in yaks.app's sandbox, or on its person's own machine, the
// one a space's tunnel goes to (`machine`, as `mcp_server.machine` names
// one). Either way it is a child session of the chat, so its report reaches
// the chat as every helper's does (@yaks/session `deliverChild`). On a
// machine nothing here runs it (./operator-machine-helper.ts).
import { workingAt } from './operator-working.ts'
import { line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import {
  calledIn,
  type ChildLimits,
  noticeParent,
  raiseNotice,
  spawnChild,
  type ToolContext,
} from '@yaks/session'
import { owns } from './operator-access.ts'
import type { OperatorStore } from './operator-store.ts'
import { refuse } from '@yaks/tools/arguments'
import type { Withholds } from '@yaks/model'
import type { Space } from './directory-types.ts'

/** Who asks for a helper, and what their agent withholds. */
export type Asker = {
  person: string
  administrative?: boolean
  withholds?: Withholds
}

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
      'Name the task or session returned by operator_chat.',
    )
  }
  return row.entity.eid
}

/** A helper started under the caller's private chat (`helperParent`) on
 * `args.brief`, with the model `args.model` names or the Operator's own
 * (`choose`), hosted as every Operator's helpers are unless `args.machine`
 * names a machine (`children`), answered at once; its report reaches the chat
 * as the session tools' helpers' do (@yaks/session `spawnChild`). */
export let spawnHelper = async (
  { store, choose, design, machine, children }: Helping,
  held: Asker,
  space: Space,
  args: Record<string, unknown>,
): Promise<{ session: string; parent: string; text: string }> => {
  let parent = await helperParent(
    store,
    { ...held, space: space.eid },
    String(args.task ?? ''),
  )
  let brief = typeof args.brief == 'string' ? args.brief : ''
  if (!brief.trim()) throw refuse('arguments', 'Give the helper a brief.')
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
    routed = await design(parent, source, brief)
    if (!routed) {
      let { helperOnMachine } = await import(
        './operator-machine-helper.ts'
      )
      let run = await helperOnMachine(store, reached, {
        brief,
        title,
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
      prompt: brief,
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
