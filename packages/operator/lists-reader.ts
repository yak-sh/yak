// The lists the MCP servers a person connected offer, read with no model
// turn (D-153799, The chair): those that wait on them in their Updates from
// the Operator, the others beside their conversation (./talk-beside.ts). Each
// is a row on the directory (`doc{title}` + `mcp_list{server, tool, args,
// waits, ord}`, set by `mcp_connect`'s `lists`), and is read by one call each
// time the page is drawn, all at once. The page knows nothing of what the rows
// are beyond the words they carry: a title, a line, and the choices a row
// offers, each answered as the person's own act through the door their relayed
// words take (./operator-relay.ts `answerAsTheirs`); an answer of words alone
// is drawn as its lines. A server on a machine that is off is said to be, and
// the page is drawn anyway.
import type { Bundle, Comp } from '@yaks/graph'
import { type Asked, reachedIn } from '@yaks/connections/mcp'
import type {
  ConnectedServers,
  ServersCtx,
} from '@yaks/connections/connected-mcp'
import type { ConnectionEnv } from '@yaks/connections/connection-reads'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { backTo, chatPath } from '@yaks/platform/routes'
import { caught } from '@yaks/workerd/defects'
import { CallError } from '@yaks/tools/errors'
import { refuse } from '@yaks/tools/arguments'
import type { Ask, Beside, Listed, Listing } from './operator-lists.ts'
import { answerAsTheirs } from './operator-relay.ts'

/** How long the page waits on the server before saying it did not answer. */
export let WAIT: number = 3000

let comp = (b: Bundle, name: string) => (b[name] ?? {}) as Comp

// The first line a body says, without the marks Markdown puts at its start.
let line = (body: unknown) =>
  String(body ?? '').split('\n').map((l) =>
    l.replace(/^\s*(#+|[-*]|\d+\.)\s+/, '').trim()
  ).find(Boolean) ?? ''

/**
 * A row the server answered, as the page draws it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { askOf } from '@yaks/operator/lists-reader'
 * equal(askOf({
 *   entity: { eid: 'e' },
 *   doc: { title: 'Pick a day', body: 'Long words.' },
 *   decision: {
 *     question: 'Which day?',
 *     choices: [{ label: 'Fri', description: 'Soon' }, { label: 'Mon' }],
 *     recommended: 'Mon',
 *   },
 * }), {
 *   eid: 'e',
 *   title: 'Pick a day',
 *   ask: 'Which day?',
 *   choices: [
 *     { label: 'Mon', description: '' },
 *     { label: 'Fri', description: 'Soon' },
 *   ],
 * })
 * equal(
 *   askOf({ entity: { eid: 'e' }, doc: { title: 'T', body: '\n1. Open it.\n2. Save.' } }).ask,
 *   'Open it.',
 * )
 * ```
 */
export let askOf = (b: Bundle): Ask => {
  let doc = comp(b, 'doc'), decision = comp(b, 'decision')
  let choices = ((decision.choices ?? []) as Comp[]).map((c) => ({
    label: String(c.label ?? ''),
    description: String(c.description ?? ''),
  })).filter((c) => c.label)
  return {
    eid: b.entity.eid,
    title: String(doc.title ?? '') || line(doc.body),
    ask: line(decision.question) || line(doc.body),
    choices: choices.toSorted((a, z) =>
      +(z.label == decision.recommended) - +(a.label == decision.recommended)
    ),
  }
}

let reaches = (server: Bundle, space: string) => {
  let { enabled, machine } = comp(server, 'mcp_server')
  return enabled !== false && (!machine || machine == space) &&
    reachedIn(server, space)
}

let mentionsIn = (servers: Bundle[]) =>
  servers.map((s) => String(comp(s, 'mentions').url ?? '')).find(Boolean)

// The read raced against `WAIT`: a machine that hangs is one that is off.
let within = <T>(work: Promise<T>, wait: number) =>
  Promise.race([
    work,
    new Promise<never>((_, no) =>
      setTimeout(() => no(refuse('unavailable', 'it did not answer')), wait)
    ),
  ])

// A list's arguments as stored: a JSON object, or none.
let argsOf = (said: unknown): Record<string, unknown> => {
  try {
    let args = JSON.parse(String(said ?? '{}'))
    return args && typeof args == 'object' && !Array.isArray(args) ? args : {}
  } catch {
    return {}
  }
}

// A list that could not be read: a machine that is off is said to be;
// anything else is reported, and the page is drawn all the same.
let unread = (listed: Listed, e: unknown): Listed => {
  if (!(e instanceof CallError)) caught(e, { request: 'lists' })
  return {
    ...listed,
    off: e instanceof CallError ? e.message : 'it could not be read',
  }
}

// A list as its server answered it.
let heard = (listed: Listed, asked: Asked): Listed => {
  if ('error' in asked) return unread(listed, asked.error)
  let { out } = asked
  let rows = (out.value?.structuredContent as { result?: Bundle[] } | undefined)
    ?.result
  if (out.value?.isError || out.value?.unavailable || !Array.isArray(rows)) {
    return { ...listed, off: out.text }
  }
  let things = rows.filter((b) => !b.entity.eid.startsWith('$'))
  return {
    ...listed,
    asks: things.map(askOf),
    lines: things.length ? [] : said(rows),
  }
}

// The lines of what an answer said in words.
let said = (rows: Bundle[]) =>
  rows.flatMap((b) => String(comp(b, 'content').body ?? '').split('\n'))
    .map((l) => l.trim()).filter(Boolean)

/** What a host lends the lists: the directory, the copy of it a refresh
 * reads, and the person's servers. */
export type ListsHost<E extends ConnectionEnv> =
  & {
    directory: (env: E) => Pick<Directory, 'listings'>
    reading: (env: E) => Pick<Directory, 'mentionServers'>
  }
  & Pick<ConnectedServers<E>, 'runConnectedCommand' | 'runConnectedCommands'>

/** A person's lists over a host. */
export type ListsReads<E> = {
  mentionsOf: (
    env: E,
    person: string,
    space: string,
  ) => Promise<string | undefined>
  listingOf: (
    env: E,
    person: string | null | undefined,
    space: string,
  ) => Promise<Listing>
  listsOf: (
    env: E,
    person: string | null | undefined,
    space: string,
    wait?: number,
  ) => Promise<Beside>
  answered: (
    env: E,
    person: string,
    space: string,
    server: string,
    ask: string,
    choice: string,
  ) => Promise<void>
}

/** A person's lists over what `host` lends. */
export let listsReads = <E extends ConnectionEnv>(
  host: ListsHost<E>,
): ListsReads<E> => {
  // The servers of `person`'s that this space's Operator reaches, with their
  // lists in order: those connected in this space (@yaks/connections/mcp
  // `reachedIn`), and one on a machine only by the Operator of the space whose
  // tunnel goes there (`Serves.machine`).
  let listings = async (env: E, person: string, space: string) => {
    let { servers, lists } = await host.directory(env).listings(person)
    let reached = servers.filter((server) => reaches(server, space))
    let at = new Map(reached.map((s) => [s.entity.eid, s]))
    return {
      servers: reached,
      lists: lists.flatMap((list) => {
        let server = at.get(String(comp(list, 'mcp_list').server))
        return server ? [{ list, server }] : []
      }).toSorted((a, z) =>
        Number(comp(a.list, 'mcp_list').ord ?? 0) -
        Number(comp(z.list, 'mcp_list').ord ?? 0)
      ),
    }
  }

  /** The link template for a conversation refresh, which draws no lists. */
  let mentionsOf = async (env: E, person: string, space: string) =>
    mentionsIn(
      (await host.reading(env).mentionServers(person))
        .filter((server) => reaches(server, space)),
    )

  // The tools' context for the person themselves, as a page of theirs calls.
  let theirs = (env: E, person: string): ServersCtx<E> =>
    ({ env, dir: host.directory(env), person }) as unknown as ServersCtx<E>

  // The lists one server offers, read as `space`'s Operator, which is whom a
  // machine opens its tools to: all at once on one connection, so a machine
  // behind a tunnel is opened once for the page and not once a list.
  let served = async (
    env: E,
    person: string,
    space: string,
    row: Bundle,
    lists: Bundle[],
    wait: number,
  ): Promise<Listed[]> => {
    let server = `mcp:${row.entity.eid}`
    let listed = lists.map((list): Listed => ({
      server,
      title: String(comp(list, 'doc').title ?? ''),
      waits: comp(list, 'mcp_list').waits === true,
      asks: [],
      lines: [],
    }))
    try {
      let asked = await within(
        host.runConnectedCommands(
          theirs(env, person),
          server,
          lists.map((list) => {
            let { tool, args } = comp(list, 'mcp_list')
            return { name: String(tool), args: argsOf(args) }
          }),
          { caller: 'operator', space },
        ),
        wait,
      )
      return listed.map((l, i) => heard(l, asked[i]))
    } catch (e) {
      // The server as a whole failed: each of its lists says so, and it is
      // reported once.
      let off = unread(listed[0], e).off
      return listed.map((l) => ({ ...l, off }))
    }
  }

  let listingOf = async (
    env: E,
    person: string | null | undefined,
    space: string,
  ): Promise<Listing> => {
    if (!person) return { size: 0, read: () => Promise.resolve([]) }
    let { servers, lists } = await listings(env, person, space)
    let mentions = mentionsIn(servers)
    // Each server's lists together, then all of them back in their order.
    let read = async (wait = WAIT) => {
      let groups = Map.groupBy(lists, (l) => l.server.entity.eid).values()
      let got = new Map(
        (await Promise.all([...groups].map(async (group) => {
          let listed = await served(
            env,
            person,
            space,
            group[0].server,
            group.map((l) => l.list),
            wait,
          )
          return group.map((l, i) => [l.list, listed[i]] as const)
        }))).flat(),
      )
      return lists.map((l) => got.get(l.list)!)
    }
    return { size: lists.length, ...mentions ? { mentions } : {}, read }
  }

  /** What `person`'s servers offer `space`'s Operator page: each list read at
   * once and in their order, and where their ids open; nothing where they set
   * nothing it reaches. */
  let listsOf = async (
    env: E,
    person: string | null | undefined,
    space: string,
    wait = WAIT,
  ): Promise<Beside> => {
    let { mentions, read } = await listingOf(env, person, space)
    return { lists: await read(wait), ...mentions ? { mentions } : {} }
  }

  /** The person's press of a choice beside a row on `space`'s Operator page:
   * their answer, as theirs. */
  let answered = (
    env: E,
    person: string,
    space: string,
    server: string,
    ask: string,
    choice: string,
  ) =>
    answerAsTheirs(
      host.runConnectedCommand,
      theirs(env, person),
      space,
      server,
      ask,
      choice,
    )

  return { mentionsOf, listingOf, listsOf, answered }
}

/** A choice pressed beside a row of `person`'s lists, sent on as their own
 * answer; the page it was pressed on is drawn again without it. */
export let choicePressed = async <E extends ConnectionEnv>(
  answered: ListsReads<E>['answered'],
  req: Request,
  env: E,
  space: Pick<Space, 'eid' | 'slug'>,
  person: string,
): Promise<Response> => {
  let form = await req.formData()
  let said = (k: string) => String(form.get(k) ?? '')
  try {
    await answered(
      env,
      person,
      space.eid,
      said('server'),
      said('ask'),
      said('choice'),
    )
  } catch (e) {
    if (!(e instanceof CallError)) throw e
    return new Response(`Your answer could not be saved: ${e.message}`, {
      status: 409,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    })
  }
  return new Response(null, {
    status: 303,
    headers: { location: backTo(env, said('back'), chatPath(space.slug)) },
  })
}
