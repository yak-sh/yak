// Stopping a session: one implementation for every host and every name it is
// asked by (the `stop` an agent holds, `session_stop`, `operator_stop`). It
// takes a session, or a task, which stands for the sessions on it, and stops
// every helper under each. Who may stop what is the host's to say (`may`).
//
// A stopped session's claims are not let go here: `session_release` (./run.ts)
// does that for any transcript that stopped, once its run is over. Nor is a
// run elsewhere reached from here: @yaks/spawn signals the process of a
// session asked to stop, and yaks.app asks a person's own machine
// (`operator_machine_stop`), each as an effect of the `stop` written here.
import { line } from '@yaks/query'
import type { Actor, Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { addressed, referenced } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import { human } from '@yaks/id'
import { CallError } from '@yaks/tools/errors'
import { CLAIM } from './comp.ts'
import { sessionsOn } from './intake.ts'
import { planWaits, unwait } from './plan-wait.ts'
import { outside } from './providers.ts'
import { type Tool, ToolError } from './react.ts'
import { entryStatus, usingOf } from './reach.ts'
import { textOf } from './state.ts'
import { belowOf } from './tree-meter.ts'
import { sessionFor, speaking } from './who.ts'
import { WAITS } from './waits.ts'
import { spawnedOf, topOf } from './working.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let BUSY = ['pending', 'running', 'queued']

/** A session of a tree being stopped, and how it stands. */
type Member = {
  eid: Eid
  /** run by a process of its own, up or yet to start */
  cli: boolean
  /** that process has started, whether or not it is over */
  launched: boolean
  /** asked to stop already, stopped, or marked ended with nothing owed */
  over: boolean
  /** at work, or due to go on by itself */
  working: boolean
}

type Tree = { session: Eid; link?: Comp; members: Member[]; waits: Eid[] }

// `session` and every session under it, however deep. One is working while its
// transcript or its process is, while it waits on budget, and while it holds a
// claim, which parks it until what the task waits on is finished.
let treeOf = async (g: Graph, session: Eid): Promise<Tree> => {
  let ids = [session, ...(await belowOf(g, session)).keys()]
  let comps = ['session', 'native', 'process', 'exit', 'stop']
    .filter((c) => g.vocab.comp(c))
  let [rows, waits, held, link] = await Promise.all([
    g.get(ids, comps),
    planWaits(g, ids),
    g.vocab.comp(CLAIM)
      ? g.read(line`.${CLAIM}.session=${ids}&.fields=${CLAIM}.session`)
      : [],
    g.vocab.comp('spawned') ? spawnedOf(g, session) : undefined,
  ])
  let holding = new Set(held.map((b) => String(comp(b, CLAIM)?.session)))
  let members = await Promise.all(
    rows.filter(Boolean).map(async (b): Promise<Member> => {
      let eid = b.entity.eid
      // As the store computes it, where it does: a tree of hundreds read
      // transcript by transcript costs more than a request has.
      let status = String(
        comp(b, 'session')?.status ?? await entryStatus(g, eid),
      )
      let busy = BUSY.includes(status)
      // A run asked for but not started has no process to say whose it is.
      // Its model does.
      let cli = !b.native &&
        (!!b.process || busy && await outside(g, eid, await usingOf(g, eid)))
      // A session may have started hundreds of runs that finished long ago.
      let ended = comp(b, 'session')?.ended === true && !busy
      let over = ended || (cli ? !!b.stop : status == 'stopped')
      return {
        eid,
        cli,
        launched: !!b.process,
        over,
        working: waits.has(eid) ||
          !over && (busy || cli && !b.exit || holding.has(eid)),
      }
    }),
  )
  return { session, link, members, waits: [...waits.keys()] }
}

let working = (t: Tree) => t.members.some((m) => m.working)

// What a helper was asked, in a line: its title, else the first words it
// was started with.
let askedOf = async (g: Graph, helper: Eid) => {
  let [row] = g.vocab.comp('doc') ? await g.get([helper], ['doc']) : []
  let title = String(comp(row, 'doc')?.title ?? '')
  if (title) return title
  let opening = await g.read(
    line`.entry.session=${helper}&.order=entry.seq&.limit=3&*`,
  )
  let first = opening.find((b) => !b.prompt && b.content)
  return textOf(first ?? { entity: { eid: helper } }).trim().split('\n')[0]
    .slice(0, 80) || 'a piece of work'
}

let halt = async (
  g: Graph,
  { session, link, members, waits }: Tree,
  { by, via }: Partial<Actor>,
): Promise<boolean> => {
  // A helper that settled takes no further step either, but a process that
  // ended with nothing left to go on for is left as it ended.
  let ends = members.filter((m) => !m.over && (m.working || !m.cli))
  if (!ends.length && !waits.length) return false
  // The person as the model knows them: the id their own words are labeled
  // with (@yaks/harness `senders`).
  let called = async (eid: Eid) =>
    human(g.vocab)((await g.get([eid], []))[0] ?? { entity: { eid } })
  let person = link && by && !via ? await called(by) : ''
  let stopper = via ? await called(via) : ''
  let parent = String(link?.parent ?? '')
  let top = parent ? await topOf(g, parent) : ''
  let leave =
    "so leave it stopped, and don't start its work again another way, until you have talked with them."
  await g.apply([
    ...top && top != parent
      ? [{
        entity: { eid: crypto.randomUUID() },
        entry: { session: top },
        notice: { child: session },
        delivery: { child: session, outcome: 'stopped' },
        content: {
          body: via
            ? `Session ${stopper} stopped helper ${session}.`
            : `The person (${person}) stopped helper ${session} ("${await askedOf(
              g,
              session,
            )}"), which one of your helpers started, ${leave}`,
        },
        $actor: { by, via: via ?? top },
      }]
      : [],
    ...(await Promise.all(waits.map((s) => unwait(g, s)))).flat(),
    ...g.vocab.comp(WAITS)
      ? ends.map(({ eid }) => ({ entity: { eid }, [WAITS]: null }))
      : [],
    ...ends.filter((m) => m.cli).map(({ eid }) => ({
      entity: { eid },
      stop: {},
      $actor: { by, via: via ?? eid },
    })),
    // A run whose process never started has nobody to write its ending, so it
    // is written here, or it would read as pending and keep its claim.
    ...ends.filter((m) => !m.cli || !m.launched).map(({ eid }) => ({
      entity: { eid: crypto.randomUUID() },
      entry: { session: eid },
      stop: {},
      content: {
        body: via
          ? `Stopped by session ${stopper}.`
          : person && eid == session
          ? `The person (${person}) stopped helper ${session}, ${leave}`
          : 'Stopped by the person watching.',
      },
      $actor: { by, via: via ?? eid },
    })),
  ], { trusted: true })
  return true
}

/**
 * Stop `session` and every helper under it, however deep, in one write: the
 * step each is in is withdrawn (./run.ts), and none goes on past it until new
 * words reopen it. A helper `by` stops says who stopped it in its stop, which
 * the session that started it reads in its report (`deliverChild`), and the
 * conversation it works for (`topOf`), where that is further up, is told
 * of its end in a notice, as a passive child's is (./child-notice.ts), which
 * no report of its own would tell it and which starts no turn. A session `via`
 * stops is named in its stop instead. A run held by a process of its own is
 * asked to stop on its session, which is what signals that process
 * (@yaks/spawn), and a wait on budget goes, so nothing resumes. Answers whether
 * any of them was working, waiting or parked; where none was, nothing is
 * written, but for a helper that reports in a notice, which a stop closes.
 */
export let stopAll = async (
  g: Graph,
  session: Eid,
  by: Eid | undefined,
  via?: Eid,
): Promise<boolean> => {
  let tree = await treeOf(g, session)
  return (working(tree) || !!tree.link?.notice) &&
    await halt(g, tree, { by, via })
}

/** What a stop came to: the session stopped, the newest where a task had
 * several, and whether any was at work. */
export type Stopped = { session: Eid; stopped: boolean }

/** Whether the caller may stop this session, as its host says. */
export type MayStop = (session: Eid) => boolean | Promise<boolean>

/**
 * Stop what `open` names, by eid, short id or a harness's own id: a session, or
 * every session at work on a task, being the one that holds it, the ones it
 * keeps and the ones started for it. Each goes with every helper under it
 * ({@link stopAll}). Answers nothing where it names no session the caller
 * `may` stop.
 *
 * ```ts
 * import { stopOn } from '@yaks/session'
 *
 * // await stopOn(graph, 'T-12', { by: person }, (s) => owns(s, person))
 * ```
 */
export let stopOn = async (
  g: Graph,
  open: string,
  { by, via }: Partial<Actor>,
  may: MayStop = () => true,
): Promise<Stopped | undefined> => {
  let on = await sessionsAt(g, open)
  let allowed = await Promise.all(on.map((s) => may(s)))
  on = on.filter((_, i) => allowed[i])
  let session = on.at(-1)
  if (!session) return
  if (on.length == 1) {
    return { session, stopped: await stopAll(g, session, by, via) }
  }
  let busy = (await Promise.all(on.map((s) => treeOf(g, s)))).filter(working)
  let under = new Set(
    busy.flatMap((t) =>
      t.members.map((m) => m.eid).filter((s) => s != t.session)
    ),
  )
  let tops = busy.filter((t) => !under.has(t.session))
  // None at work: the newest, as a session named alone.
  if (!tops.length) {
    return { session, stopped: await stopAll(g, session, by, via) }
  }
  for (let t of tops) await halt(g, t, { by, via })
  return { session: tops.at(-1)!.session, stopped: true }
}

// The entity of `kind` a title names, a session's before its task's, which
// often shares it; nothing where it names none.
let titled = async (g: Graph, open: string, kind: string) => {
  if (!g.vocab.comp(kind)) return
  try {
    return (await referenced(g, [open], kind))[0]
  } catch (error) {
    if (!(error instanceof Refused)) throw error
  }
}

// The sessions `open` names, the one to answer for last.
let sessionsAt = async (g: Graph, open: string): Promise<Eid[]> => {
  if (!open) return []
  let find = (id: string) => sessionFor(g, id, ['session.id'])
  let found = await find(open)
  if (found) return [found.entity.eid]
  let [eid] = await addressed(g, [open])
  if (eid == open) {
    let named = await titled(g, open, 'session')
    if (named && await find(named)) return [named]
    eid = await titled(g, open, 'task') ?? eid
  }
  if (!g.vocab.comp('task')) return []
  let [task] = await g.get(
    [eid],
    ['task', CLAIM].filter((c) => g.vocab.comp(c)),
  )
  if (!task?.task) return []
  let on = (await sessionsOn(g, eid)).map((b) => b.entity.eid)
  let holder = comp(task, CLAIM)?.session
  return holder && !on.includes(String(holder)) ? [String(holder), ...on] : on
}

/** {@link stopOn} as a tool answers it, in a line. */
export let stopSaid = async (
  g: Graph,
  open: string,
  actor: Partial<Actor>,
  may?: MayStop,
): Promise<string> => {
  let found = await stopOn(g, open, actor, may)
  if (!found) {
    throw new CallError(
      'session',
      `not a session, or a task any session is on: ${open}`,
    )
  }
  let [eid] = await addressed(g, [open])
  let [row] = await g.get([eid], [])
  let name = row ? human(g.vocab)(row) : open
  return found.stopped
    ? `${name} asked to stop, with every helper under it`
    : `${name} was not working, so there was nothing to stop`
}

/** The `stop` a session holds. */
export let stopTool = (g: Graph): Tool => ({
  name: 'stop',
  description:
    'Stop a session, or every session at work on a task, and every helper under it. The step each is in is withdrawn and none starts another until it is sent new input.',
  parameters: {
    type: 'object',
    properties: {
      session: {
        type: 'string',
        description: "a session's S- number, eid or harness id, or a task's id",
      },
    },
    required: ['session'],
  },
  run: async (args, ctx) => {
    if (!ctx) throw new ToolError('caller', 'session tool requires a caller')
    let actor = await speaking(g, { entity: { eid: ctx.session } })
    return await stopSaid(g, String(args.session), actor)
  },
})

/** Stop a fork under the same conversation when its request changes. */
export let stopFork = (g: Graph, by: Eid): Tool => ({
  name: 'session_stop',
  description:
    'Stop an earlier fork of this conversation when the person changes what the work is for.',
  parameters: {
    type: 'object',
    properties: {
      session: {
        type: 'string',
        description: 'The earlier fork’s session id.',
      },
    },
    required: ['session'],
  },
  run: async ({ session }, ctx) => {
    if (!ctx) throw new ToolError('caller', 'session tool requires a caller')
    let found = await stopOn(
      g,
      String(session),
      { by, via: ctx.session },
      async (s) => {
        let [target] = await g.get([s], ['spawned', 'fork'])
        return !!target?.fork && s != ctx.session &&
          comp(target, 'spawned')?.parent == await topOf(g, ctx.session)
      },
    )
    if (!found) {
      throw new ToolError(
        'session',
        'Name an earlier fork of this conversation.',
      )
    }
    return JSON.stringify(found)
  },
})
