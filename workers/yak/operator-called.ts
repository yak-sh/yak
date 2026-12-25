// A tool the kernel calls in a space's Operator (operator-api.ts `call`), run
// as the person: a chat, a conversation, a helper, or a tool on the space's
// tasks and goals.
import type { Space } from '@yaks/platform/directory-types'
import type { Calling } from '@yaks/operator/operator-calling'
import { conversant, owns } from '@yaks/operator/operator-access'
import { writes } from '@yaks/member'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { worded } from '@yaks/tools/result'
import { valueIn } from '@yaks/tools/value'
import { addressed, type Bundle } from '@yaks/graph'
import { WORK, worked } from '@yaks/operator/app-working'
import type { Held } from './build-door.ts'
import type { Operator } from './operator-lent.ts'
import { keptOf } from '@yaks/operator/operator-files'
import { caughtUp } from './operator-host.ts'

type Args = Record<string, unknown>
type Host = {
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
  let tasks = await import('@yaks/operator/operator-work')
  let reader = {
    person: held.person,
    member: writes(held.role),
    ...held.actor ? { actor: held.actor } : {},
  }
  let lent = to == 'session_spawn'
    ? {
      '@yaks/spawn': {
        chats: (await import('@yaks/operator/operator-helpers'))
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
    let { patched } = await import('@yaks/operator/operator-work')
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
    let { helperAsked } = await import('@yaks/operator/operator-helpers')
    let rows = await working(host, held, space, {
      ...calling,
      to: 'session_spawn',
      args: helperAsked(args),
    })
    return { ...valueIn(rows), text: worded(rows) }
  }
  if (READS.has(to)) return reading(host, held, to, args)
  if (TALKS.has(to)) {
    let { converse } = await import('@yaks/operator/operator-conversations')
    let kept = files.map((f) => keptOf(space, f))
    return converse(await host.work(), held, space, to, args, kept)
  }
  return working(host, held, space, calling)
}
