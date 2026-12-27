// The kernel's doors onto a store's draft branches: made, listed, read,
// written, trashed, restored and merged into main. The host lends its graph and
// makes the store ready for a first branch.
import { json } from '@yaks/api'
import type { Actor, Bundle, Graph } from '@yaks/graph'
import { Refused, Stale } from '@yaks/graph/errors'
import { type Choice, type Conflict, merge } from '@yaks/journal'
import { writer } from '@yaks/member/app-authority'
import { whole } from '@yaks/query'
import { Unseeded } from '@yaks/sqlite'
import { PAUSE } from './mover.ts'
import type { StoreKind } from './store-words.ts'

/** What a host lends the doors onto its store's branches. */
export type BranchHost = {
  kind: () => StoreKind
  graph: () => Graph
  /** the graph whose writes are the kernel's own */
  kernel: () => Graph
  /** turns the store's versions on, and waits while its live rows become them */
  ready: () => Promise<void>
  /** writes rows on a branch as they are */
  apply: (rows: Bundle[], branch: number) => Bundle[] | Promise<Bundle[]>
}

// How often a merge is worked out again over a main that moved.
let AGAIN = 2

/** The `/branches` doors of the store `host` holds. The host lets in only the
 * kernel. */
export let branching = (
  host: BranchHost,
): (request: Request) => Promise<Response> => {
  let missing = () => json({ error: 'NotFound', message: 'no route' }, 404)

  // A branch merged into main (@yaks/journal `merge`), as `actor`, the
  // releasing caller: three ways per property, one batch, and the branch
  // dropped once it is in. While a conflict has no pick nothing is written
  // and the branch stays, and the answer is the conflicts. A main that moved
  // between the merge's read and its write refuses the write rather than
  // lose that change, and the merge is worked out again over it.
  let merging = async (
    id: number,
    picks: Choice[],
    actor: Actor | null,
  ): Promise<{ conflicts: Conflict[]; merged: number }> => {
    let merged = merge(host.kernel())
    for (let n = 0;; n++) {
      try {
        let m = await merged(id, picks, actor ?? undefined)
        if (!m.conflicts.length) await host.graph().branches!.drop(id)
        return { conflicts: m.conflicts, merged: m.bundles.length }
      } catch (e) {
        if (!(e instanceof Stale) || n >= AGAIN) throw e
      }
    }
  }

  // `/branches` itself: the branches listed, or one made.
  let all = async (request: Request) => {
    if (request.method == 'GET') {
      let trash = new URL(request.url).searchParams.get('trash') == 'true'
      return json({
        branches: await host.graph().branches?.list(trash) ?? [],
      })
    }
    if (request.method != 'POST') return missing()
    await host.ready()
    return json({ branch: await host.graph().branches!.make() }, 201)
  }

  // One branch's doors, by method and name.
  let one = async (request: Request, id: number, door = '') => {
    let graph = host.graph(), { branches } = graph
    if (!branches) return missing()
    switch (`${request.method} ${door}`) {
      case 'DELETE ':
        await branches.drop(id)
        return new Response(null, { status: 204 })
      case 'POST restore':
        await branches.restore(id)
        return json({ branch: (await branches.list()).find((b) => b.id == id) })
      case 'GET changes':
        return json({ changes: await branches.changes(id) })
      case 'POST query': {
        let { query } = await request.json() as { query?: unknown }
        if (typeof query != 'string') throw new Refused('a query is required')
        // The caller's line is read whole, as their own store's query door
        // reads it.
        return json({ rows: await graph.read(whole(query), { branch: id }) })
      }
      case 'POST apply': {
        let { bundles } = await request.json() as { bundles?: unknown }
        if (!Array.isArray(bundles)) throw new Refused('bundles are required')
        return json({ applied: await host.apply(bundles as Bundle[], id) })
      }
      case 'POST merge': {
        let { picks = [] } = await request.json() as { picks?: Choice[] }
        if (!Array.isArray(picks)) throw new Refused('picks are a list')
        return json(await merging(id, picks, writer(request)))
      }
    }
    return missing()
  }

  return async (request) => {
    if (host.kind() != 'app') return missing()
    let [, id, door] = new URL(request.url).pathname
      .match(/^\/branches(?:\/(\d+))?(?:\/(\w+))?$/) ?? []
    try {
      if (id != null) return await one(request, Number(id), door)
      return door ? missing() : await all(request)
    } catch (e) {
      if (e instanceof Unseeded) {
        let retry = Math.ceil(PAUSE / 1000)
        return Response.json({ error: e.name, message: e.message, retry }, {
          status: 503,
          headers: { 'retry-after': String(retry) },
        })
      }
      if (e instanceof Refused) {
        return json({ error: 'Refused', message: e.message }, 400)
      }
      throw e
    }
  }
}
