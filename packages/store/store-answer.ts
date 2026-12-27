// What a store that is ready answers, in the order it asks: the kernel's own
// questions, a branch, the doors its host lists, a release's notice, and last
// its socket, queries and writes. The host lends its graph, its callers'
// standing and its doors.
import { type Authenticate, json, refuse, type Subs } from '@yaks/api'
import { readBatch, READS } from '@yaks/api/read-batches'
import { answering, type Handler, type Passing } from '@yaks/api/routed'
import { MEND_PATH } from '@yaks/durable-object/directory-protocol'
import { reset } from '@yaks/durable-object/door'
import type { Sockets } from '@yaks/durable-object'
import type { Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import type { CallerStanding } from './caller-standing.ts'
import { BRANCH, HEED, HEED_OPERATOR, WAKE } from './door.ts'
import type { Heralds } from './heralding.ts'
import { announceRelease } from './page-notice.ts'
import type { StoreKind } from './store-words.ts'

/** What a host lends its store's answers. */
export type StoreAnswerHost = {
  kind: () => StoreKind
  graph: () => Graph
  callers: Pick<CallerStanding, 'read' | 'onBranch'>
  authenticate: Authenticate
  /** brings the directory's serving copy level again */
  mend: () => Promise<void>
  /** the subscriptions of a branch, or main's */
  subs: (branch: number | null) => Subs | Promise<Subs>
  /** streams an agent's answer to a visitor */
  visitor: (request: Request, subs: Subs) => Response | Promise<Response>
  branch: (request: Request, id: number) => Response | Promise<Response>
  /** the doors beside its reads and writes, asked in order */
  doors: () => Passing[]
  /** keeps the space a release's notice names */
  space: (space: string) => void
  /** sends one packet to every open page */
  broadcast: (packet: string, request: string) => void
  live: () => Pick<Sockets, 'accept'>
  heralds: Pick<Heralds, 'heed'>
  query: Handler
  /** every other read and write */
  route: Handler
}

/** Answers a request; `notice` is the version a release's notice names. */
export let storeAnswer = (
  host: StoreAnswerHost,
): (request: Request, notice: number | null) => Promise<Response> =>
async (request, notice) => {
  let path = new URL(request.url).pathname
  let kernel = request.headers.get('x-yak-kernel') == '1'
  let directory = host.kind() == 'directory'
  // Brought up for the request behind it, and nothing more.
  if (path == WAKE && kernel) return new Response(null, { status: 204 })
  if (path == MEND_PATH && kernel && request.method == 'POST' && directory) {
    await host.mend()
    return new Response(null, { status: 204 })
  }
  if (kernel && path == '/role-reach' && request.method == 'GET') {
    return Response.json(
      await host.graph().rows('.count', host.callers.read(request)),
    )
  }
  let named = path.startsWith('/branches') ? null : request.headers.get(BRANCH)
  if (named != null && !/^\d+$/.test(named)) {
    throw new Refused(`no branch ${named}`)
  }
  let branch = named == null ? null : Number(named)
  if (kernel && path == '/visitor-stream' && request.method == 'GET') {
    return await host.visitor(request, await host.subs(branch))
  }
  if (branch != null) {
    let id = branch
    return await host.callers.onBranch(id, () => host.branch(request, id))
  }
  let said = await answering(host.doors(), request)
  if (said) return said
  // A release belongs to the store, not a subscription. Tell even sockets
  // whose page has not subscribed yet; the page decides when to reload.
  if (notice != null) {
    let space = request.headers.get('x-yak-space')
    if (space) host.space(space)
    return announceRelease(
      notice,
      (packet) => host.broadcast(packet, 'POST /released'),
    )
  }
  if (path == '/ws') return await opened(host, request, directory)
  if (path == '/query') {
    if (host.kind() == 'app') {
      let heed = request.headers.get(HEED)
      if (heed) host.heralds.heed('borrowers', heed)
      let operator = request.headers.get(HEED_OPERATOR)
      if (operator) host.heralds.heed('operators', operator)
    }
    return await host.query(request)
  }
  if (path == READS && directory) {
    return await readBatch(request, host.query, reset)
  }
  return await host.route(request)
}

// The socket is a read that stays open, and the one door @yaks/api does not
// answer here: hibernation is the runtime's, so its sockets take it. So the
// policy every other door asks is asked by hand, at the handshake. The
// directory holds no app, so nobody has standing on its own socket: a person's
// reads are `/person/ws`, and this one is not opened only to be refused on its
// first frame.
let opened = async (
  host: StoreAnswerHost,
  request: Request,
  directory: boolean,
): Promise<Response> => {
  if (directory) {
    return json(
      { error: 'NotFound', message: 'the directory’s socket is /person/ws' },
      404,
    )
  }
  let actor
  try {
    actor = await host.authenticate(request)
  } catch (e) {
    return refuse(e, request)
  }
  let read = host.callers.read(request)
  return host.live().accept(request, read, { actor, speaks: read.speaks })
}
