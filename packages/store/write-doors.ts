// A store's two write doors. The write log's (@yaks/api/receipts `door`) keeps
// what the object could not commit beside the graph and replays it in order,
// one replay at a time, and its hook completes each write in its batch's
// transaction. The apply door (@yaks/api `applier`) is what the log commits
// each write it lands through. What they read of the object is read as it is
// needed: each incarnation opens storage, words and a graph of its own.
import {
  type Applier,
  applier,
  type Applying,
  type Authenticate,
  refuse,
} from '@yaks/api'
import { type Door, door, type Host as LogHost } from '@yaks/api/receipts'
import type { Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { policy } from '@yaks/member'
import { editing, writer } from '@yaks/member/app-authority'
import { defect, stopped } from '@yaks/workerd/defects'
import { elapsed } from '@yaks/workerd/hops'
import type { callerStanding } from './caller-standing.ts'
import { ROUTE_MEMORY } from './route-memory.ts'
import type { vouches } from './vouches.ts'
import { keyed } from './write-log.ts'

/** What a store object lends its write doors. */
export type WriteDoorsHost =
  & Pick<
    LogHost,
    'now' | 'ready' | 'serve' | 'refused' | 'arm' | 'stage' | 'retry'
  >
  & {
    name: () => string | null
    app: () => string | null
    /** the graph a caller writes */
    graph: () => Graph
    vocab: () => LogHost['vocab']
    /** the write log, on the object's own connection */
    writes: () => LogHost['log']
    /** a graph whose writes are the kernel's own (./kernel-writes.ts) */
    kernel: (graph: Graph) => Graph
    /** when the object may write again, and what it writes until then */
    window: Pick<LogHost['window'], 'refusal' | 'free'>
    /** takes what a request says of the app the store holds */
    learn: (request: Request) => unknown
    vouches: () => Pick<ReturnType<typeof vouches>, 'during' | 'stale'>
    callers: () => Pick<
      ReturnType<typeof callerStanding>,
      'read' | 'vouchOf' | 'passesWrite'
    >
    authenticate: Authenticate
    write: NonNullable<Applying['write']>
    tags: NonNullable<Applying['tags']>
  }

/** One store object's write doors. */
export type WriteDoors = { log: Door; applying: Applying; apply: Applier }

export let writeDoors = (host: WriteDoorsHost): WriteDoors => {
  // Only a request that says something new waits: any other commits in the
  // turn it was asked in.
  let news = (request: Request) => request.headers.has(ROUTE_MEMORY)
  let log: Door = door({
    get log() {
      return host.writes()
    },
    get vocab() {
      return host.vocab()
    },
    now: host.now,
    window: { ...host.window, stops: stopped },
    ready: (request) => elapsed('apply_ready_wait', () => host.ready(request)),
    serve: host.serve,
    commit: async (request, mark) => {
      if (news(request)) {
        try {
          await host.learn(request)
        } catch (error) {
          if (
            error instanceof Refused &&
            (error as Refused & { status?: number }).status != 503
          ) {
            return refuse(error)
          }
          throw error
        }
      }
      return host.vouches().during(request, () => apply.apply(request, mark))
    },
    authorize: async (request) => {
      if (news(request)) await host.learn(request)
      await host.vouches().during(request, () => apply.authorize(request))
    },
    keeps: (told) => !keyed(told),
    answer: (request, response) => apply.answer(request, response),
    refused: host.refused,
    writer,
    arm: host.arm,
    report: (e, request) => defect(e, { request, store: host.name() }),
    stage: host.stage,
    retry: host.retry,
  })
  // `x-yak-kernel` is the platform writing about its own data: the
  // server-owned properties are admitted and @yaks/member's guard stands down
  // (./kernel-writes.ts). The flag is the kernel's by construction: a store is
  // only ever reached through a request its host builds from scratch, and
  // ./door.ts `storeOf` strips the whole vouch set from any request it is
  // handed, so it can never arrive from outside.
  let applying: Applying = {
    get graph() {
      return host.graph()
    },
    authenticate: host.authenticate,
    read: (request) => host.callers().read(request),
    write: host.write,
    trust: (request) =>
      request.headers.get('x-yak-kernel') == '1'
        ? { graph: host.kernel(host.graph()), actor: writer(request) }
        : undefined,
    tags: host.tags,
    authorize: (request) =>
      editing(
        policy(host.graph().storage, { ignore: host.vouches().stale }),
        host.app,
        host.authenticate,
        (req) => host.callers().vouchOf(req),
        (v) => !!v.passes && host.callers().passesWrite(v.passes),
      )(request),
    log,
  }
  let apply = applier(applying)
  return { log, applying, apply }
}
