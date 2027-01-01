// The tools that ask a space's Operator: requests and conversations with it,
// its helpers, and reading, settling, stopping or retrying its work. A host
// lends the way to the Operator and admits the caller to a space.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { writes } from '@yaks/member'
import { refuse, rejected } from '@yaks/tools/arguments'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { saying } from '@yaks/tools/value'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/directory/directory'
import type { Space } from '@yaks/platform/directory-types'
import { operatorRetry, retryOf } from './operator-retry.ts'
import type { HistoryAsked, OperatorRead } from './operator-history.ts'
import type { Open } from './operator-settle.ts'
import {
  appsAt,
  appsNamed,
  filedUnder,
  listedIn,
  listedUnder,
} from './operator-filing.ts'
import { operatorStop } from './operator-stop.ts'
import {
  letIn,
  letOut,
  type Letting,
  lettingIn,
  lettingOut,
} from './operator-beyond.ts'

/** What a host lends to ask Operators as one person. */
export type Operating = {
  person: string
  directory: Pick<Directory, 'seats' | 'reachable'>
  /** the space a call names, the platform's admin let in as its owner */
  space: (args: Comp, write: boolean) => Promise<{ space: Space; who: Who }>
  /** false where a reply is answered, which may start nothing */
  remote?: boolean
  /** the tool `to` called in the space's Operator: its value */
  call: (space: Space, who: Who, to: string, args: Comp) => Promise<unknown>
  /** rows written to the space's Operator store, as applied */
  apply: (space: Space, who: Who, rows: Bundle[]) => Promise<Bundle[]>
  /** the newest work there, or the one task or conversation named; a refusal
   * with status 404 where it is missing or not theirs */
  read: (
    space: Space,
    who: Who,
    asked: Omit<HistoryAsked, 'space'>,
  ) => Promise<OperatorRead>
  /** rows of theirs removed, with what exists only because of them: the eids
   * removed */
  remove: (space: Space, who: Who, ids: string[]) => Promise<string[]>
  /** what waits there that they may settle */
  open: (space: Space, who: Who) => Promise<Open[]>
  /** what `ids` name of that, settled for `reason` */
  settle: (
    space: Space,
    who: Who,
    ids: string[],
    reason: string,
  ) => Promise<Open[]>
  /** which Operators work in the caller's spaces, theirs to decide, and the
   * headers its writes go as */
  letting: Letting & { as: Record<string, string> }
  /** show what this call opened in the caller's own conversation */
  link?: (space: string, open: unknown) => void
  /** hears the space an answer is about */
  reported?: (space: Space) => void
}

/** What a host lends these tools, as their `reach` option. */
export type Operated = { operators: Operating }

let named = (ids: unknown) => Array.isArray(ids) ? ids.map(String) : []

type Said = { space: Space; text: string; value: Record<string, unknown> }

let ask = async (
  host: Operating,
  args: Comp,
  write: boolean,
  door: (space: Space, who: Who) => Promise<unknown>,
): Promise<Said> => {
  if (write && host.remote === false) {
    throw refuse(
      'access',
      'A reply cannot start an authenticated Operator conversation.',
    )
  }
  let { space, who } = await host.space(args, write)
  if (!writes(who.role)) {
    throw refuse('access', 'only a member who writes can read operator work')
  }
  // The Operator's refusal of the caller's arguments stays a refusal. A
  // read naming a task and no space means the one of the caller's spaces
  // whose Operator holds it, when the space it defaulted to does not.
  let value = await door(space, who).catch(async (error) => {
    let { status = 500, message, summary, detail } = error as Error & {
      status?: number
      summary?: string
      detail?: string
    }
    if (status == 404 && !write && args.space == null && args.task) {
      let found = await elsewhere(host, args, space, door)
      if (found) return ({ space } = found).value
    }
    if (status == 404 && !write && summary && detail) {
      let looked = args.space == null && args.task
        ? `Looked in ${space.slug}, the space this call defaulted to, and ` +
          'in every other space you write in. '
        : `Looked in ${space.slug}. `
      throw new CallError('missing', summary, looked + detail)
    }
    throw status < 500 ? rejected(status, message) : error
  }) as Record<string, unknown>
  // A request's answer is words, said once beside the rest of its value; a
  // conversation's read is its value alone.
  let { text, ...rest } = value
  return typeof text == 'string'
    ? { space, text, value: rest }
    : { space, text: '', value }
}

// The caller's other spaces whose Operator answers `door`, asked at once: the
// one that does, or none. Two answering is a question only the caller can
// settle, so the refusal names them.
let elsewhere = async (
  host: Operating,
  args: Comp,
  tried: Space,
  door: (space: Space, who: Who) => Promise<unknown>,
) => {
  let seats = (await host.directory.seats(host.person))
    .filter((s) => s.space.eid != tried.eid && writes(s.role))
  let found = (await Promise.all(
    seats.map(async ({ space }) => {
      let { who } = await host.space({ ...args, space: space.slug }, false)
      return { space, value: await door(space, who) }
    }).map((p) => p.catch(() => null)),
  )).filter((f) => f != null)
  if (found.length > 1) {
    throw refuse(
      'arguments',
      `space: name one of ${found.map((f) => f.space.slug).join(', ')} — ` +
        `each has ${args.task}`,
    )
  }
  return found[0]
}

/** A tool on the space's tasks and goals, run in its Operator's store,
 * answering the bundles it applied there. A new task for an app is filed in
 * the app's own space where the call names no other and the caller writes
 * there, and a list of one app's or space's tasks (`.in=`) reads that space. */
export let working = async (
  host: Operating,
  name: string,
  { space, ...args }: Comp,
  write: boolean,
): Promise<Bundle[]> => {
  let apps = await appsNamed(
    name,
    args,
    () => host.directory.reachable(host.person, true),
  )
  if (space == null && name == 'task_new') {
    space = [...apps.values()].find((at) => !at.guest && writes(at.role))
      ?.space.slug
  }
  let said = listedIn(name, args)
  let reach = said ? await host.directory.reachable(host.person, true) : []
  if (space == null && said) {
    let own = appsAt(said, reach).filter((at) => !at.guest && writes(at.role))
    space = own.length == 1
      ? own[0].space.slug
      : own.length
      ? undefined
      : (await host.directory.seats(host.person))
        .find((s) => s.space.slug == said)?.space.slug
  }
  return (await ask(
    host,
    { space },
    write,
    (at, who) =>
      host.call(
        at,
        who,
        name,
        listedUnder(name, filedUnder(args, apps, at.eid), at, reach),
      ),
  )).value as unknown as Bundle[]
}

let conversationSpaces = async (host: Operating) =>
  (await host.directory.seats(host.person))
    .filter((s) => writes(s.role) && !s.space.trashed)
    .map((s) => s.space)

let conversationProject = async (host: Operating, project: unknown) => {
  if (typeof project == 'string' && /^P-\d+$/.test(project)) {
    let slugs = (await conversationSpaces(host)).map((s) => s.slug).sort()
    throw refuse(
      'arguments',
      refusalWords(
        `${project} is a numbered project ID. Pass a space UUID from `,
        commandRef('conversation_projects'),
        ' as project' +
          (slugs.length
            ? `, or use one of your space slugs (${slugs.join(', ')}).`
            : '.'),
      ),
    )
  }
  return project
}

/** The Operator and conversation tools. */
export let runs = (
  _host: unknown,
  { reach: { operators: host } }: { reach: Operated },
): Runs => {
  let told = async (asking: Promise<Said>) => {
    let { space, text, value } = await asking
    host.reported?.(space)
    return saying(text, value)
  }
  let calling = (to: string, { space, ...args }: Comp, write: boolean) =>
    ask(host, { space }, write, (at, who) => host.call(at, who, to, args))
  // Shown in the caller's own conversation as what this call opened.
  let linked = async (asking: Promise<Said>) => {
    let said = await asking
    host.link?.(said.space.eid, said.value.task ?? said.value.session)
    return said
  }
  let chat = (call: Bundle) =>
    told(linked(calling('operator_chat', argsOf(call), true)))
  // A conversation tool of @yaks/harness's, run in the space's Operator store
  // as the person.
  let conversing = (tool: string, write: boolean) => async (call: Bundle) => {
    let { project, ...args } = argsOf(call)
    let space = await conversationProject(host, project)
    return await told(linked(calling(tool, { ...args, space }, write)))
  }
  return {
    operator_chat: chat,
    operator_run: chat,
    // The spaces the person may talk in: each where their seat writes.
    conversation_projects: async () =>
      saying('', {
        owner: host.person,
        projects: (await conversationSpaces(host)).map((space) => ({
          id: space.eid,
          title: space.title ?? space.slug,
        })),
      }),
    conversation_start: conversing('conversation_start', true),
    conversation_send: conversing('conversation_send', true),
    conversation_read: conversing('conversation_read', false),
    conversation_recent: conversing('conversation_recent', false),
    // The older name of `session_spawn` with a chat, translated in the
    // Operator's own object: one still on the code before a deploy answers the
    // name it knows.
    helper_spawn: (call) => told(calling('helper_spawn', argsOf(call), true)),
    operator_read: async (call) => {
      let args = argsOf(call)
      if (args.since != null && !args.task) {
        throw refuse(
          'arguments',
          refusalWords(
            'since reads one task or conversation: name it in task, by its ' +
              "task id or its conversation's session id, for example " +
              JSON.stringify({ task: 'T-12', since: args.since }) +
              '. Call ',
            commandRef('operator_read'),
            ' without since to list the most recent ' +
              'tasks and conversations.',
          ),
        )
      }
      let word = (k: string) =>
        typeof args[k] == 'string' && args[k] ? { [k]: args[k] } : {}
      let section = args.section
      let asked: Omit<HistoryAsked, 'space'> = {
        ...word('task'),
        ...word('before'),
        ...word('since'),
        ...typeof args.limit == 'number' ? { limit: args.limit } : {},
        ...typeof args.maxBytes == 'number' ? { maxBytes: args.maxBytes } : {},
        ...section === 'comments' || section === 'sessions' ? { section } : {},
        ...args.context === true ? { context: true } : {},
      }
      return await told(
        ask(
          host,
          args,
          false,
          async (space, who) => {
            let read = await host.read(space, who, asked)
            // First, so a queued run is seen to be one, beside what was
            // already said to it. As `text` it would be the whole answer.
            return read.capacity ? { capacity: read.capacity, ...read } : read
          },
        ),
      )
    },
    operator_remove: (call) => {
      let args = argsOf(call)
      return told(
        ask(host, args, true, async (space, who) => {
          let ids = named(args.ids)
          if (!ids.length) {
            throw refuse('arguments', 'Name what to remove in ids.')
          }
          return { removed: await host.remove(space, who, ids) }
        }),
      )
    },
    operator_settle: (call) => {
      let args = argsOf(call)
      return told(
        ask(host, args, true, async (space, who) => {
          let ids = named(args.ids)
          if (!ids.length) return { open: await host.open(space, who) }
          let reason = String(args.note ?? '').trim()
          if (!reason) {
            throw refuse(
              'arguments',
              'Say in note why each no longer waits, for whoever opens it.',
            )
          }
          return { settled: await host.settle(space, who, ids, reason) }
        }),
      )
    },
    operator_admit: async (call) => {
      let args = argsOf(call)
      if (host.remote === false) {
        throw refuse('access', 'A reply cannot let an Operator into a space.')
      }
      let who = host.letting
      if (args.remove === true) {
        let { space, operator } = await lettingOut(who, args)
        await letOut(who.dir, space, operator.eid, who.as)
        return saying(
          `${operator.slug}'s Operator no longer works in ${space.slug}`,
        )
      }
      let { space, operator, role } = await lettingIn(who, args)
      await letIn(who.dir, space, operator, role, who.person, who.as)
      return saying(
        `${operator.slug}'s Operator can now ${
          role == 'viewer' ? 'read' : 'make changes'
        } in ${space.slug}`,
      )
    },
    operator_stop: (call) => {
      let args = argsOf(call)
      return told(
        ask(host, args, true, async (space, who) => {
          let task = String(args.task ?? '')
          let [row] = await host.apply(space, who, [operatorStop(task)])
          return { task, session: row.entity.eid, stopped: !!row.stop }
        }),
      )
    },
    operator_retry: (call) => {
      let args = argsOf(call)
      return told(
        ask(host, args, true, async (space, who) =>
          retryOf(
            await host.apply(space, who, [
              operatorRetry(String(args.request ?? '')),
            ]),
          )),
      )
    },
  }
}
