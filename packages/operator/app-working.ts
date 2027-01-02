/**
 * An agent's call, followed as work on an app: what the kernel asks of the
 * space's Operator store before and after the call's tool runs, and what it
 * adds to the answer. The store's half is @yaks/session/changes, reached by the names
 * in {@link WORK} through the kernel's own call.
 *
 * Following a call never fails it or holds it up: what a task lacks is asked
 * for on the answer, once the task is written.
 *
 * @module
 */
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import { CallError } from '@yaks/tools/errors'
import { line } from '@yaks/query'
import {
  type Change,
  changed,
  reminder,
  type Standing,
  standing,
  taken,
  type Worker,
  type Working,
  workingLines,
  workingOn,
} from '@yaks/session/changes'
import { citeRequest } from '@yaks/task/tools'
import {
  keepSaid,
  saidRows,
  saidSession,
  type Talk,
} from '@yaks/connector/person-said'

/** One agent's work on an app: the assistant, and the person it works for. */
export type AppWorking = Working & { agent: string; person?: string }

/** What the yak CLI is called. The machine it runs on holds the agent's
 * transcript, the person's request in it, so none is asked for here. */
export let CLI = 'yak CLI'

/** The worker a conversation is, with the rows that open its session. */
export let workerOf = (
  { person, by }: { person: string; by: string },
  talk: Talk,
): Worker =>
  'session' in talk ? { session: talk.session, by, asked: true } : {
    session: saidSession({ person, ...talk }),
    by,
    opening: saidRows({ person, ...talk, words: '' }).slice(0, 1),
    asked: talk.agent == CLI,
  }

// The person's words from a client with an older tool list, which sends them
// with a change: kept as their own entry and cited by its task.
let citing = async (
  g: Graph,
  person: string,
  talk: Talk,
  task: string,
  words: string,
) => {
  if ('session' in talk || !words.trim()) return
  let { entry } = await keepSaid(g, { person, ...talk, words: words.trim() })
  await citeRequest(g, task, entry)
}

let listed = async (
  g: Graph,
  app: string,
  now: number,
  session?: string,
): Promise<AppWorking[]> => {
  let rows = await workingOn(g, app, now, session)
  if (!rows.length) return []
  let sessions = await g.get(rows.map((r) => r.session), ['relayed'])
  let by = new Map(sessions.map((b) => [b.entity.eid, b.relayed as Comp]))
  return rows.map((r) => {
    let { agent = 'Operator', person } = (by.get(r.session) ?? {}) as {
      agent?: string
      person?: string
    }
    return { ...r, agent, ...person ? { person } : {} }
  })
}

/** What the kernel calls in the store, by name. */
export let WORK: Set<string> = new Set([
  'app_work_standing',
  'app_work_changed',
  'app_work_task',
  'app_work_list',
])

type Asked = {
  talk?: Talk
  app: string
  change: Change
  task: string
  words?: string
}

/** Answer one of {@link WORK} in the store, for whoever the kernel vouched. */
export let worked = async (
  g: Graph,
  who: { person: string; by: string },
  to: string,
  args: Record<string, unknown>,
  now: number,
): Promise<unknown> => {
  let { talk, app, change, task, words } = args as Asked
  let worker = talk && workerOf(who, talk)
  if (talk && worker && 'session' in talk) {
    let [link] = await g.read(
      line`.contains&.edge.to=${talk.session}&?edge .limit=1`,
    )
    let from = (link?.edge as Comp | undefined)?.from
    if (from) worker.task = String(from)
  }
  if (to == 'app_work_list') {
    return await listed(g, app, now, worker?.session)
  }
  if (!talk || !worker) return null
  if (to == 'app_work_standing') return await standing(g, app, worker, now)
  if (to == 'app_work_changed') {
    let at = await changed(g, worker, change, now)
    if (words && at.asks.includes('words')) {
      await citing(g, who.person, talk, at.task, words)
    }
    return at
  }
  await taken(g, worker, task, now)
  return null
}

/** What a host lends to follow one call. */
export type Followed = {
  /** the agent's conversation, or none where nobody can tell which it is */
  talk?: Talk
  /** the person's words, where a client with an older tool list sends them */
  words?: () => string | undefined
  call: (
    space: Space,
    who: Who,
    to: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>
  names: (people: string[]) => Promise<Map<string, string>>
  /** work the answer never waits on */
  behind: (work: Promise<unknown>) => void
  report: (error: unknown) => void
  now: () => number
}

type Place = { space: Space; app: App; who: Who }

/** One call, followed. */
export type Following = {
  /** the call was let in to change an app */
  changing: (at: Place) => void
  /** its tool succeeded: keep what it changed, and say what its task lacks */
  settled: (tool: string) => Promise<string | undefined>
  /** the name of the task a change to this app is for, which stands in for a
   * release message nobody wrote */
  title: (at: Place) => Promise<string | undefined>
  /** the app was released: keep it on its task, and say what the task lacks */
  released: (
    at: Place,
    release: Change['release'],
  ) => Promise<string | undefined>
  /** a task tool answered these rows */
  tasked: (
    space: Space,
    who: Who,
    tool: string,
    args: Record<string, unknown>,
    rows: Bundle[],
  ) => Promise<void>
  /** who else is on an app, as lines and as data */
  working: (at: Place) => Promise<{ lines: string[]; rows: AppWorking[] }>
}

// A store on the code before this one has no such call, and a caller who
// writes in the app alone has no seat at the space's store.
let absent = (error: unknown) =>
  error instanceof CallError && ['missing', 'access'].includes(error.code)

// Tools let in as a writer that change nothing people see.
let LOOKS = new Set(['app_preview', 'app_test', 'store_trace'])

/** Follow one call. */
export let following = (host: Followed): Following => {
  let { talk } = host
  let places = new Map<string, Place>()
  let asks = new Map<string, Promise<Standing | undefined>>()
  let ask = async <T>(
    { space, who }: Pick<Place, 'space' | 'who'>,
    to: string,
    args: Record<string, unknown>,
  ): Promise<T | undefined> => {
    try {
      return await host.call(space, who, to, {
        ...talk ? { talk } : {},
        ...args,
      }) as T ?? undefined
    } catch (error) {
      if (!absent(error)) host.report(error)
    }
  }
  // Asked once a call for each app, beside the tool.
  let stands = (at: Place) => {
    let asked = asks.get(at.app.eid) ??
      ask<Standing>(at, 'app_work_standing', { app: at.app.eid })
    asks.set(at.app.eid, asked)
    return asked
  }
  // The CLI may open a graph of its own, whose task tools share these names,
  // so its agent is given the command that reaches this one.
  let named = ({ space }: Place) => (tool: string) =>
    talk && 'agent' in talk && talk.agent == CLI
      ? `\`yak --host yaks.app ${tool} --space ${space.slug}\``
      : tool
  let given = (at: Standing): Standing =>
    host.words?.()
      ? { ...at, asks: at.asks.filter((one) => one != 'words') }
      : at
  // An assistant reaches many spaces, so it is told which holds the task.
  let asking = (at: Place, stood: Standing) =>
    reminder(
      given(stood),
      named(at),
      talk && 'agent' in talk && talk.agent != CLI ? at.space.slug : undefined,
    )
  return {
    changing: (at) => {
      if (!talk || !at.who.person || places.has(at.app.eid)) return
      places.set(at.app.eid, at)
      void stands(at)
    },
    settled: async (tool) => {
      if (LOOKS.has(tool)) return
      // Taken as they settle: a caller that follows several calls as one
      // keeps each change once, and asks afresh for the next.
      let owed = [...places.values()].map((at) => ({ at, asked: stands(at) }))
      places.clear()
      asks.clear()
      let said = await Promise.all(owed.map(async ({ at, asked }) => {
        let was = await asked
        let keeping = ask<Standing>(at, 'app_work_changed', {
          change: { target: at.app.eid, did: tool },
          words: host.words?.(),
        })
        if (!was || !asking(at, was)) {
          host.behind(keeping)
          return
        }
        // The line names the task, so it waits for the write that makes it.
        let kept = await keeping
        return kept && asking(at, kept)
      }))
      return said.find((line) => line)
    },
    title: async (at) => talk && (await stands(at))?.title,
    released: async (at, release) => {
      if (!talk) return
      places.delete(at.app.eid)
      asks.delete(at.app.eid)
      let kept = await ask<Standing>(at, 'app_work_changed', {
        change: { target: at.app.eid, did: 'app_deploy', release },
        words: host.words?.(),
      })
      return kept && asking(at, {
        ...kept,
        asks: kept.asks.filter((one) => one != 'moved'),
      })
    },
    tasked: async (space, who, tool, args, rows) => {
      if (!talk || tool != 'task_new' && tool != 'task_update') return
      let tasks = tool == 'task_update'
        ? [args.task ?? (args.updates as Comp[] | undefined)?.[0]?.task]
          .flatMap((task) => task ? [String(task)] : [])
        : rows.filter((b) => b.task).map((b) => b.entity.eid)
      // A task filed for later is nobody's yet.
      if (!tasks.length || args.status != 'wip') return
      await ask({ space, who }, 'app_work_task', { task: tasks[0] })
    },
    working: async (at) => {
      let rows = await ask<AppWorking[]>(at, 'app_work_list', {
        app: at.app.eid,
      }) ?? []
      let people = [...new Set(rows.flatMap((r) => r.person ?? []))]
      let names = people.length ? await host.names(people) : new Map()
      return {
        rows,
        lines: workingLines(rows, host.now(), ({ agent, person }) => {
          let name = person && names.get(person)
          return name ? `${agent} for ${name}` : agent
        }),
      }
    },
  }
}
