// The doors the directory's store answers the kernel alone: its bookkeeping,
// a signed-in person's socket, where people are, what is used, when each
// store's alarm is due and which eids each may hold. Every other store
// answers that there is no such route. The host lends the graph and sockets.
import { json, readBody, refuse } from '@yaks/api'
import type { Handler, Passing } from '@yaks/api/routed'
import type { Bundle, Graph, ReadOpts } from '@yaks/graph'
import { fromKernel, kernelDoor, noRoute } from '@yaks/store/kernel-door'
import { whereaboutsAsked } from './directory.ts'
import type { PagePresence } from './page-presence.ts'
import { ALARM_AT, takeAlarm } from './store-alarm.ts'
import { taking, TRANSLATED, USED } from './used.ts'

/** What a host lends the directory's doors. */
export type DirectoryDoorsHost = {
  /** whether this store is the directory */
  directory: () => boolean
  graph: () => Graph
  /** the graph as the kernel writes it */
  kernel: () => Graph
  /** writes rows as the platform's own bookkeeping, unstamped */
  write: (rows: Bundle[]) => unknown
  /** what the caller may read */
  reader: (request: Request) => ReadOpts
  /** takes up a person's socket */
  accept: (
    request: Request,
    read: ReadOpts,
    opening: ReturnType<PagePresence['opening']>,
  ) => Response | Promise<Response>
  presence: () => PagePresence
  eids: Handler
  /** where somebody coming back is counted */
  steps: () => Parameters<typeof taking>[1]['steps']
}

/** The directory's doors, over what its store's host lends. */
export let directoryDoors = (host: DirectoryDoorsHost): Passing[] => {
  // A door that is nobody's on another store.
  let only = (path: string, handle: Handler) =>
    kernelDoor(
      '*',
      path,
      (request) => host.directory() ? handle(request) : noRoute(),
    )
  // A door another store leaves to its own routes.
  let passing = (method: string, path: string, handle: Handler): Passing => ({
    method,
    path,
    handle: (request) =>
      fromKernel(request) && host.directory() ? handle(request) : null,
  })
  let rows = () => ({
    read: (q: Parameters<Graph['read']>[0]) => host.graph().read(q),
    write: host.write,
  })
  let used: Handler = (request) =>
    taking(request, { ...rows(), steps: host.steps() })
  let whereabouts: Handler = async (request) =>
    Response.json(
      await host.presence().whereabouts(
        host.graph(),
        await whereaboutsAsked(request),
      ),
    )

  return [
    // The directory's bookkeeping, written from the kernel (@yaks/graph `book`).
    passing('POST', '/book', async (request) => {
      try {
        let written = JSON.parse(await readBody(request)) as Bundle[]
        return json(await host.kernel().book(written))
      } catch (e) {
        return refuse(e, request)
      }
    }),
    passing('*', '/person/ws', (request) => {
      let read = host.reader(request)
      return host.accept(
        request,
        read,
        host.presence().opening(request, read.person),
      )
    }),
    passing('GET', '/whereabouts', whereabouts),
    passing('POST', '/whereabouts', whereabouts),
    // What the directory keeps of its apps' and people's use.
    only(USED, used),
    only(TRANSLATED, used),
    // When an app's store next wakes, as the store says it.
    {
      ...only(ALARM_AT, (request) => takeAlarm(request, rows())),
      method: 'POST',
    },
    // Which eids each app's store may hold (./eid-door.ts).
    only('/eids', host.eids),
  ]
}
