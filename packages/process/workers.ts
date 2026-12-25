// A stack's workers as processes: the bell @yaks/host/workers describes (that
// package depends on this one, so the shape is met here rather than imported).
//
// The process that rings owns the workers it starts. Each runs the owner's
// code, reaches the store through the owner's door, and is told of ready runs
// on a Unix socket of its own. It looks for work as soon as it listens, ends
// itself once idle by closing that socket first, and so a ring either reaches
// it or finds nobody there and starts another. A ring lost between the two
// costs a wait: the store rings again for a run nobody took.
//
// Every start is an entity of its own, `service` beside `process`, so the exit
// of one is never recorded on the next.
import type { Eid, Graph } from '@yaks/graph'
import { type Clock, sleep, system } from '@yaks/fp'
import { PROCESS, SERVICE } from './comp.ts'
import { type Machine, machine, Unreached } from './machine.ts'
import type { Spec } from './run.ts'

/** How a stack's workers are run. */
export type Options = {
  /** how long a worker has to start answering, in milliseconds (default 30
   * seconds) */
  birth?: number
  /** where the workers' sockets, pidfiles and output are kept */
  dir?: string
  clock?: Clock
  machine?: Machine
}

/** What this needs of the host whose workers it runs. */
export type Parent = {
  graph: Pick<Graph, 'read' | 'apply' | 'get'>
  /** the command that runs one worker, listening for rings on `socket` */
  works: (worker: string, socket: string) => Promise<Spec>
}

/** The workers of one host. */
export type Working = {
  /** tell a worker there are ready runs, starting it where it is not up */
  ring: (worker: string) => Promise<void>
  /** start none from now on, let each finish what it took, and settle once
   * they are gone */
  close: () => Promise<void>
}

// How often a worker that is starting or stopping is asked after.
let BEAT = 50

/** Run `parent`'s workers as processes. */
export let workers = (parent: Parent, options: Options = {}): Working => {
  let { birth = 30_000, clock = system } = options
  let on = options.machine ?? machine({ dir: options.dir })
  let { graph } = parent
  let up = new Map<string, Eid>()
  let all = new Set<Eid>()
  let starting = new Map<string, Promise<Eid | undefined>>()
  let closed = false

  let alive = async (eid: Eid): Promise<boolean> => {
    let [row] = await graph.get([eid])
    let pid = (row?.[PROCESS] as { pid?: number | null } | undefined)?.pid
    return !!pid && await on.alive(eid, pid)
  }

  let start = async (worker: string): Promise<Eid | undefined> => {
    let eid = crypto.randomUUID() as Eid
    let spec = await parent.works(worker, await on.socket(eid))
    if (closed) return
    let command = [spec.command, ...spec.args ?? []].join(' ')
    await graph.apply([{ entity: { eid }, [SERVICE]: { command } }])
    all.add(eid)
    await on.launch(graph, eid, spec)
    let by = clock.now() + birth
    while (!await on.reached(eid)) {
      if (closed) return
      if (!await alive(eid) || clock.now() >= by) {
        throw new Error(
          `the worker ${worker} did not start: ` +
            (await on.said(eid)).join('\n'),
        )
      }
      await sleep(BEAT, undefined, clock)
    }
    up.set(worker, eid)
    return eid
  }

  let ensure = (worker: string): Promise<Eid | undefined> => {
    let work = starting.get(worker)
    if (!work) {
      work = start(worker).finally(() => starting.delete(worker))
      starting.set(worker, work)
    }
    return work
  }

  // Asks a worker to finish and waits: how long that takes is the work's, and
  // the owner's own deadline bounds it.
  let end = async (eid: Eid) => {
    let [row] = await graph.get([eid])
    let pid = (row?.[PROCESS] as { pid?: number | null } | undefined)?.pid
    if (!pid || !await on.alive(eid, pid)) return
    await on.signal(eid, pid, 'TERM')
    while (await on.alive(eid, pid)) await sleep(BEAT, undefined, clock)
  }

  return {
    ring: async (worker) => {
      while (!closed) {
        let eid = up.get(worker) ?? await ensure(worker)
        if (!eid) return
        try {
          let answer = await on.fetch(
            eid,
            new Request('http://worker/ring', { method: 'POST' }),
          )
          await answer.body?.cancel()
          // It is ending, and has yet to close its socket.
          if (answer.status == 410) throw new Unreached(eid)
          if (!answer.ok) {
            throw new Error(
              `the worker ${worker} answered a ring ${answer.status}`,
            )
          }
          return
        } catch (error) {
          // A ring carries nothing, so one cut off by a worker closing its
          // socket is a ring nobody heard.
          if (
            !(error instanceof Unreached) && !closed && await on.reached(eid)
          ) throw error
          // It went idle, or died: the next one is started. Another ring may
          // have started it already.
          if (up.get(worker) == eid) up.delete(worker)
        }
      }
    },
    close: async () => {
      closed = true
      await Promise.allSettled(starting.values())
      await Promise.all([...all].map(end))
    },
  }
}
