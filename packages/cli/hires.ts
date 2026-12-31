// The store's side of the workers a config declares, for the plugin that runs
// them as processes (@yaks/host `Host.works`): the command that runs one, the
// door it takes its runs through, and the look that rings again for a run
// nobody came for. A worker's own side is ./worker.ts.
import { api, denoListen, type Listener } from '@yaks/api'
import { doors, type Effects } from '@yaks/effects'
import { graphDoor } from '@yaks/effects/remote-graph'
import * as disk from '@yaks/file/io'
import { type Clock, sleep, system } from '@yaks/fp'
import type { Graph } from '@yaks/graph'
import type { Config } from '@yaks/host'
import { type StoreTools, toolDoor } from '@yaks/host/tool-door'
import { bell, type Workers } from '@yaks/host/workers'
import { admitter, managedRoom } from '@yaks/machine/room'
import { saying } from '@yaks/tools/call-door'
import { Interrupted } from '@yaks/tools/errors'
import { standDoor, type Standing } from '@yaks/tools/stand'
import { eagerServe } from '@yaks/process/eager'
import { resolve } from 'node:path'
import { yak } from './serves.ts'

/** The store a host's workers reach. */
export type Store =
  & { graph: Graph; fx: Effects }
  & Standing
  & Partial<StoreTools>

/** The door over a store, for its workers alone: whoever reaches it is
 * trusted, so what it listens on is the caller's to guard. */
export let doorOf = (
  store: () => Store,
): (request: Request) => Response | Promise<Response> => {
  let { graph } = store()
  return api({
    graph,
    // A worker reads as the store does, never as a caller nobody named.
    read: () => ({ person: undefined }),
    trust: () => ({ graph, actor: null }),
    trusted: {
      ...doors(() => store().fx, saying),
      ...graphDoor,
      ...standDoor(store),
      ...toolDoor(() => {
        let { tools = [], reply, meaning } = store()
        return { tools, reply, meaning }
      }),
    },
  })
}

/** How one host runs its workers. */
export type Hiring = {
  works: (
    worker: string,
    start: { eid: string; socket: string; beside?: boolean },
  ) => ReturnType<typeof yak>
  /** whether this computer has room for another, by the measure a spawned
   * agent starts by */
  room: () => Promise<boolean>
  /** shut the door, once every worker is gone */
  close: () => Promise<void>
}

/** How the config at `path` runs its workers. The door opens with the first
 * of them, on a socket in a directory only this user can enter. */
export let hires = (path: string, store: () => Store): Hiring => {
  type Open = {
    dir: string
    at: string
    server: Listener
    parked: Awaited<ReturnType<typeof eagerServe>>
  }
  let open: Promise<Open> | undefined
  let opened = () =>
    open ??= (async () => {
      let dir = await disk.makeTempDir({ prefix: 'yak-door-' })
      let at = `${dir}/store.sock`
      let door = doorOf(store)
      let server = denoListen({ path: at, onListen: () => {} }, door)
      let parked = await eagerServe(`${at}.park`, door)
      return { dir, at, server, parked }
    })()
  return {
    room: admitter(managedRoom),
    works: async (worker, { eid, socket, beside }) =>
      yak(resolve(path), socket, [
        'worker',
        '--name',
        worker,
        '--as',
        eid,
        '--socket',
        socket,
        '--door',
        (await opened()).at,
        ...beside ? ['--beside'] : [],
      ]),
    close: async () => {
      if (!open) return
      let { dir, server, parked } = await open
      await Promise.all([server.shutdown(), parked.close()])
      await disk.remove(dir, { recursive: true })
    },
  }
}

/** Start the workers a person waits on before their first run is due: each
 * `realtime` one is rung once, and one that cannot start is reported. */
export let rouse = async (
  { workers = {} }: Pick<Config, 'workers'>,
  lent: Readonly<Record<string, Workers>> | undefined,
  report: (error: unknown) => void,
): Promise<void> => {
  let names = Object.keys(workers).filter((name) => workers[name].realtime)
  if (!names.length) return
  let { ring } = bell(lent)
  await Promise.all(
    names.map(async (name) => {
      try {
        await ring(name, '', '')
      } catch (error) {
        report(error)
      }
    }),
  )
}

/** The longest a run put off, or one whose ring was lost, waits to be looked
 * for (ms). A store hears the runs another process commits, but not one it
 * puts off, as a worker leaving a handover does with the calls it held: only
 * a look finds those, and a person waits on them. */
export let LOOK = 1_000

/** Ring the workers for runs nobody came for, until the signal aborts. */
export let ringing = async (
  fx: Pick<Effects, 'ring'>,
  signal: AbortSignal,
  report: (error: unknown) => void,
  clock: Clock = system,
): Promise<void> => {
  while (!signal.aborted) {
    let at: number | null = null
    try {
      at = await fx.ring()
    } catch (error) {
      // A closing host can cut off the read that was already in flight.
      if (
        signal.aborted &&
        error instanceof Interrupted &&
        error.code == 'signal'
      ) return
      report(error)
    }
    let wait = at == null ? LOOK : Math.min(LOOK, at - clock.now())
    await sleep(Math.max(50, wait), signal, clock)
  }
}
