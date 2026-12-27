// The pages of a store's draft branches, each composed the first time one is
// asked for: its graph, a registry of its own, and the sockets tagged with it,
// taken up again by each incarnation as main's are. Its writes are authorized
// by the grants it reads, and no receipt is kept of them.
import type { Applying, Subs } from '@yaks/api'
import type { Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { mint } from '@yaks/graph/mint'
import { writer } from '@yaks/member/app-authority'
import { line } from '@yaks/query'
import type { GraphPages } from './graph-pages.ts'

/** What a store object lends the pages of its branches. */
export type BranchOpeningsHost = {
  graph: () => Graph
  /** a branch's graph whose writes are the kernel's own */
  kernel: (graph: Graph, branch: number) => Graph
  /** how main's writes are applied, which a branch's follow */
  applying: () => Applying
  /** today's authority to write, by the grants `graph` holds */
  authorize: (graph: Graph) => NonNullable<Applying['authorize']>
  subs: (graph: Graph, branch: number) => Subs
  pages: (
    graph: Graph,
    subs: Subs,
    applying: Applying,
    branch: number,
  ) => GraphPages
}

/** The open branches of one store. */
export type BranchOpenings = {
  /** a branch's pages, opened once; `request` also warms its first read */
  open: (id: number, request?: Request) => Promise<GraphPages>
  /** every branch open now, those that failed to open left out */
  all: () => Promise<GraphPages[]>
  /** opens a branch afresh when it is next asked for */
  forget: (id: number) => void
  /** forgets every branch, once main is composed again */
  reset: () => void
}

/** The branch pages of the store `host` lends. */
export let branchOpenings = (host: BranchOpeningsHost): BranchOpenings => {
  let held = new Map<number, Promise<GraphPages>>()

  let made = async (id: number, request?: Request) => {
    let { branches } = host.graph()
    if (!branches) throw new Refused(`no branch ${id}`)
    let graph = await branches.on(id)
    let pages = host.pages(graph, host.subs(graph, id), {
      ...host.applying(),
      graph,
      trust: (request) =>
        request.headers.get('x-yak-kernel') == '1'
          ? { graph: host.kernel(graph, id), actor: writer(request) }
          : undefined,
      authorize: (request) => host.authorize(graph)(request),
      log: undefined,
    }, id)
    await pages.live.wake(true)
    // On opening or reopening a test branch, warm both the member policy
    // and the schema. A fresh eid avoids scanning the branch's rows.
    if (request) {
      let url = new URL('/query', request.url)
      url.searchParams.set('q', line`.entity.eid=${mint()}`)
      let read = await pages.reading(
        new Request(url, { headers: request.headers }),
      )
      await read.body?.cancel()
    }
    return pages
  }

  return {
    open: (id, request) => {
      let within = held, open = within.get(id)
      if (open) return open
      let opening = made(id, request)
      opening.catch(() => {
        if (within.get(id) == opening) within.delete(id)
      })
      within.set(id, opening)
      return opening
    },
    all: async () =>
      (await Promise.allSettled(held.values()))
        .flatMap((one) => one.status == 'fulfilled' ? [one.value] : []),
    forget: (id) => void held.delete(id),
    reset: () => void (held = new Map()),
  }
}
