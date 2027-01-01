// A tool the kernel calls in a space's Operator (operator-api.ts `call`), run
// as the person: a chat, a conversation, a helper, or a tool on the space's
// tasks and goals.
import type { Space } from '@yaks/platform/directory-types'
import type { Calling } from './operator-calling.ts'
import { conversant } from './operator-access.ts'
import { conversationAt, converse } from './operator-conversations.ts'
import { writes } from '@yaks/member'
import { refuse } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import { worded } from '@yaks/tools/result'
import { valueIn } from '@yaks/tools/value'
import { MACHINE_ONLY } from '@yaks/model/machine'
import { seed } from '@yaks/session/seed'
import { addressed, type Bundle, type Comp } from '@yaks/graph'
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

// Acts that wait for their person's yes, which another assistant may ask for:
// run through the Operator's own tools, whose approvals file the question.
let ASKED = new Set([
  'connection_attach',
  'connection_limit',
  'integration_set',
  'integration_publish',
  'space_set',
])
let READS = new Set(['conversation_read', 'conversation_recent'])
let TALKS = new Set(['conversation_start', 'conversation_send'])

let chatting = async ({ store, work, chat }: Host, held: Held, args: Args) => {
  // Refused before the Operator is made.
  if (args.task) await conversationAt(store, held, String(args.task))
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

// The provider and model of a run that reports to no chat, settled as the
// Operator settles its own: by any name it knows, whether or not this store
// has a row for it, and written here so the run's request can point at them.
// Naming no provider asks the caller's own machine where one serves them, so
// their subscription answers and the space pays nothing: with no model named
// either, on the tier the run asks. A run a person starts themselves is held
// only to the plan's limit; an agent's waits for weekly pace, as one it starts
// on that machine does. A provider a
// registered machine lends (@yaks/spawn/machines) is left as named.
let settled = async (
  { store: { g }, work }: Host,
  held: Held,
  space: Space,
  args: Args,
): Promise<Args> => {
  let named = async (comp: 'provider' | 'model') => {
    let said = args[comp] ? String(args[comp]) : undefined
    if (!said) return {}
    let eid = (await g.address([said], comp)).get(said) ?? said
    let row = (await g.get([eid], [comp]))[0]?.[comp] as Comp | undefined
    return { row, name: String(row?.name ?? said) }
  }
  let [from, model] = await Promise.all([named('provider'), named('model')])
  if (from.row?.machine) return args
  let choose = async (provider?: string) =>
    (await work()).choose(held, space, model.name, provider)
  let own = () =>
    choose(MACHINE_ONLY).catch((error) => {
      if (!(error instanceof CallError)) throw error
    })
  let chosen = from.name
    ? await choose(from.name)
    : await own() ?? (model.name ? await choose() : undefined)
  if (!chosen) return args
  let mine = chosen.provider == MACHINE_ONLY
  let rows = seed(mine && !model.name ? { provider: chosen.provider } : chosen)
  if (mine) {
    rows[0].provider = { ...rows[0].provider as Comp, transport: 'machine' }
  }
  let kept = (await g.get(rows.map((b) => b.entity.eid))).filter(Boolean)
  if (
    kept.length < rows.length ||
    mine && (kept[0].provider as Comp | undefined)?.transport != 'machine'
  ) await g.apply(rows, { trusted: true })
  let [provider, asked] = rows.map((b) => b.entity.eid)
  let { force, ...rest } = args
  let waited = mine ? !held.actor || force === true && !held.run : force
  return {
    ...rest,
    provider,
    ...asked ? { model: asked } : {},
    ...waited == null ? {} : { force: waited },
  }
}

let working = async (
  host: Host,
  held: Held,
  space: Space,
  { to, args: given, talk }: Calling,
) => {
  let { store, work } = host
  let args = to == 'session_spawn' && !given.chat
    ? await settled(host, held, space, given)
    : given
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
  let { id, to, args, files = [], talk } = calling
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
  // The call's id names its words, so a call sent again says them once
  // (./operator-calling.ts `REPEATABLE`).
  let words = { ...args, request: args.request ?? id }
  if (to == 'operator_chat') return chatting(host, held, words)
  if (to == 'helper_spawn') {
    let { helperAsked } = await import('./operator-helpers.ts')
    let rows = await working(host, held, space, {
      ...calling,
      to: 'session_spawn',
      args: helperAsked(args),
    })
    return { ...valueIn(rows), text: worded(rows) }
  }
  if (ASKED.has(to)) {
    return (await (await host.work()).tools(held, space)).run(to, args)
  }
  if (READS.has(to)) return reading(host, held, to, args)
  if (TALKS.has(to)) {
    let kept = files.map((f) => keptOf(space, f))
    return converse(await host.work(), held, space, to, words, kept)
  }
  return working(host, held, space, calling)
}
