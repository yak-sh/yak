// A tool the kernel calls in a space's Operator (operator-api.ts `call`), run
// as the person: a chat, a conversation, a helper, or a tool on the space's
// tasks and goals.
import type { Space } from '@yaks/platform/directory-types'
import type { Calling } from './operator-calling.ts'
import { conversant, owns } from './operator-access.ts'
import { writes } from '@yaks/member'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { worded } from '@yaks/tools/result'
import { valueIn } from '@yaks/tools/value'
import { addressed, type Bundle } from '@yaks/graph'
import { WORK, worked } from './app-working.ts'
import type { Role } from '@yaks/platform/directory-types'
import type { Asker } from './operator-working.ts'
import type { Operator } from './operator-runtime.ts'
import { keptOf } from './operator-files.ts'
import { caughtUp } from './operator-host.ts'
import { filesOn } from './operator-filing.ts'

type Args = Record<string, unknown>

/** Whom a call is run as: the person, their seat, and the space. */
export type Held = Asker & { role: Role | null; space: string }

/** What the store's host lends a call. */
export type Host = {
  store: Operator['store']
  /** the Operator itself, made only for a tool that starts work */
  work: () => Promise<Operator>
  /** operator_chat, its answer waited on as the host can */
  chat: (operator: Operator, held: Held, args: Args) => Promise<unknown>
}

let READS = new Set(['conversation_read', 'conversation_recent'])
let TALKS = new Set(['conversation_start', 'conversation_send'])

let chatting = async ({ store, work, chat }: Host, held: Held, args: Args) => {
  if (args.task && !await owns(store, String(args.task), held)) {
    throw refuse(
      'missing',
      refusalWords(
        'That conversation is missing.\nCall ',
        commandRef('operator_read'),
        ' with no task to ' +
          'list your recent tasks and conversations in this space, and pass ' +
          'one of their ids. A conversation started in another space is read ' +
          'there.',
      ),
    )
  }
  return chat(await work(), held, args)
}

let reading = async ({ store }: Host, held: Held, to: string, args: Args) => {
  let { conversations } = await import('@yaks/session/conversations')
  let [said] = await conversations(conversant(store, held))[to]!({
    entity: { eid: crypto.randomUUID() },
    call: { to, args: { ...args, project: held.space } },
    $actor: { by: held.person },
  }, store.g) as Bundle[]
  return JSON.parse(String((said.content as { body: string }).body))
}

let working = async (
  { store, work }: Host,
  held: Held,
  space: Space,
  { to, args, talk }: Calling,
) => {
  if (
    to == 'machine_register' && args.browser_key_hash != null &&
    held.role != 'owner'
  ) {
    throw refuse(
      'access',
      'Only a space owner can attach a browser to the space.',
    )
  }
  // The space is a project here from its Operator's first turn, and work may
  // be filed on it before one.
  if (
    filesOn(args, space.eid) &&
    !(await store.g.get([space.eid], ['project']))[0]?.project
  ) {
    await store.g.apply([{ entity: { eid: space.eid }, project: {} }], {
      trusted: true,
    })
  }
  let tasks = await import('./operator-work.ts')
  let reader = {
    person: held.person,
    member: writes(held.role),
    ...held.actor ? { actor: held.actor } : {},
  }
  let lent = to == 'session_spawn'
    ? {
      '@yaks/spawn': {
        chats: (await import('./operator-helpers.ts'))
          .helpersFor(work, held, space),
      },
    }
    : undefined
  return store.readable(
    await tasks.working(store, reader, to, args, talk, lent),
  )
}

export let calledIn = async (
  host: Host,
  asker: Held,
  space: Space,
  calling: Calling,
): Promise<unknown> => {
  let { to, args, files = [], talk } = calling
  let held = talk?.run ? { ...asker, run: talk.run } : asker
  await caughtUp(host.store)
  if (WORK.has(to)) {
    let { g } = host.store
    let [task] = args.task ? await addressed(g, [String(args.task)]) : []
    return worked(
      g,
      { person: held.person, by: held.actor ?? held.person },
      to,
      { ...args, ...task ? { task } : {} },
      Date.now(),
    )
  }
  if (to == 'graph_apply') {
    let { patched } = await import('./operator-work.ts')
    let rows = await patched(
      host.store,
      {
        person: held.person,
        member: writes(held.role),
        ...held.actor ? { actor: held.actor } : {},
      },
      args.bundles as Bundle[],
      args.check === true,
      talk,
    )
    return host.store.readable(rows)
  }
  if (to == 'operator_chat') return chatting(host, held, args)
  if (to == 'helper_spawn') {
    let { helperAsked } = await import('./operator-helpers.ts')
    let rows = await working(host, held, space, {
      ...calling,
      to: 'session_spawn',
      args: helperAsked(args),
    })
    return { ...valueIn(rows), text: worded(rows) }
  }
  if (READS.has(to)) return reading(host, held, to, args)
  if (TALKS.has(to)) {
    let { converse } = await import('./operator-conversations.ts')
    let kept = files.map((f) => keptOf(space, f))
    return converse(await host.work(), held, space, to, args, kept)
  }
  return working(host, held, space, calling)
}
