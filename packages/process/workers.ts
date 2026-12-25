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
// A worker that holds all it can says so to a ring, and another process of it
// is started beside it where the machine has room. Where there is none its runs
// stay rows, and the store's next ring asks again.
//
// Every start is an entity of its own, `service` beside `process`, so the exit
// of one is never recorded on the next.
import type { Eid, Graph } from '@yaks/graph'
import { type Clock, sleep, system } from '@yaks/fp'
import { PROCESS, SERVICE } from './comp.ts'
import { type Machine, machine, Unreached } from './machine.ts'
import type { Spec } from './run.ts'
import { ENDING, FULL } from './rung.ts'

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
  /** the command that runs one worker, listening for rings on `socket`.
   * `beside` is one started because the others are full: it ends once idle,
   * whatever its worker does */
  works: (worker: string, socket: string, beside: boolean) => Promise<Spec>
  /** Whether the machine has room for one more process, which it then holds
   * for it. Unset, each worker has one process and no more. */
  room?: () => Promise<boolean>
  /** whether a person waits on this worker: its first process starts on a full
   * machine too */
  realtime?: (worker: string) => boolean
  /** hears that the machine's room could not be read */
  report?: (error: unknown) => void
}

/** The workers of one host. */
export type Working = {
  /** tell a worker there are ready runs, starting a process of it where none
   * is up or all are full, if the machine has room */
  ring: (worker: string) => Promise<void>
  /** start none from now on, let each finish what it took, and settle once
   * they are gone */
  close: () => Promise<void>
}

// How often a worker that is starting or stopping is asked after.
let BEAT = 50

// How long a machine found full, or unreadable, is taken to stay so: workers
// short of room are rung often, and each reading costs a process.
let BREATH = 1_000

/** Run `parent`'s workers as processes. */
export let workers = (parent: Parent, options: Options = {}): Working => {
  let { birth = 30_000, clock = system } = options
  let on = options.machine ?? machine({ dir: options.dir })
  let { graph } = parent
  // Each worker's processes, the oldest first: it is rung first, so the later
  // ones fall idle as the work thins out.
  let up = new Map<string, Eid[]>()
  let all = new Set<Eid>()
  let starting = new Map<string, Promise<Eid | undefined>>()
  let closed = false
  let unfit: { at: number; unread: boolean } | undefined

  let alive = async (eid: Eid): Promise<boolean> => {
    let [row] = await graph.get([eid])
    let pid = (row?.[PROCESS] as { pid?: number | null } | undefined)?.pid
    return !!pid && await on.alive(eid, pid)
  }

  // A room nobody can read holds back no worker's first process, or its runs
  // would wait for ever.
  let fits = async (worker: string, first: boolean): Promise<boolean> => {
    if (first && parent.realtime?.(worker)) return true
    if (!parent.room) return first
    if (!unfit || clock.now() - unfit.at >= BREATH) {
      unfit = undefined
      try {
        if (await parent.room()) return true
        unfit = { at: clock.now(), unread: false }
      } catch (error) {
        parent.report?.(error)
        unfit = { at: clock.now(), unread: true }
      }
    }
    return unfit.unread && first
  }

  let start = async (worker: string): Promise<Eid | undefined> => {
    let first = !up.get(worker)?.length
    if (!await fits(worker, first) || closed) return
    let eid = crypto.randomUUID() as Eid
    let spec = await parent.works(worker, await on.socket(eid), !first)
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
    up.set(worker, [...up.get(worker) ?? [], eid])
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

  // One process's answer to a ring: `gone` where it went idle or died.
  let tell = async (
    worker: string,
    eid: Eid,
  ): Promise<'heard' | 'full' | 'gone'> => {
    try {
      let answer = await on.fetch(
        eid,
        new Request('http://worker/ring', { method: 'POST' }),
      )
      await answer.body?.cancel()
      if (answer.status == FULL) return 'full'
      // It has yet to close its socket.
      if (answer.status == ENDING) throw new Unreached(eid)
      if (!answer.ok) {
        throw new Error(`the worker ${worker} answered a ring ${answer.status}`)
      }
      return 'heard'
    } catch (error) {
      // A ring carries nothing, so one cut off by a worker closing its socket
      // is a ring nobody heard.
      if (
        !(error instanceof Unreached) && !closed && await on.reached(eid)
      ) throw error
      up.set(worker, (up.get(worker) ?? []).filter((e) => e != eid))
      return 'gone'
    }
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
        for (let eid of up.get(worker) ?? []) {
          if (await tell(worker, eid) == 'heard') return
          if (closed) return
        }
        // One that fills as it starts has its store ring for what it left, and
        // that ring comes while the start is still waited for: it goes on to
        // the next process. The ring that began the start has its answer.
        let joined = starting.has(worker)
        let eid = await ensure(worker)
        if (!eid) return
        // It looked as it started, perhaps before this ring's run was written.
        let said = await tell(worker, eid)
        if (said == 'heard' || said == 'full' && !joined) return
      }
    },
    close: async () => {
      closed = true
      await Promise.allSettled(starting.values())
      await Promise.all([...all].map(end))
    },
  }
}
