// Retained graph removals, through the Store's own authority boundary.
// Directory callers are kernel code; app archives belong to named editors,
// including in apps whose ordinary writes are open to visitors. An app's
// editors may also erase what they name for good (`/trash/erase`), an
// upload's bytes with it, through `drop`.
import { dead, type Graph, signed } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import {
  purgeEntities,
  purgeFallen,
  readTrash,
  restoring,
  type Trash,
} from '@yaks/graph/trash'
import { handled } from '@yaks/graph/read'
import { detached } from '@yaks/graph/storage'
import { hexOf, SHORT } from '@yaks/id'
import { starting } from '@yaks/id/graph'
import { json } from '@yaks/api'
import type { Route } from '@yaks/api/routed'
import { appReader, vouchOf, writer } from '@yaks/member/app-authority'

import { fromKernel } from './kernel-door.ts'
import { type Restored, trashPage } from './trash-wire.ts'

/** The Store's trash doors (`trashDoor`). */
export let TRASH_DOORS = [
  '/trash',
  '/trash/restore',
  '/trash/erase',
  '/trash/purge',
  '/trash/purge-entities',
]

/** What a host records of an erase of these entities: what is about to go,
 * then that it is gone. */
export type Erasing = (eids: string[]) => {
  record: (erased: string[], uploads: string[]) => unknown
  finish: () => unknown
}

let eidsOf = (value: unknown): string[] => {
  if (
    !Array.isArray(value) || !value.length ||
    value.some((id) => typeof id != 'string' || !id)
  ) throw new Refused('trash needs the retained entities’ ids')
  return value
}

// The eids a listing is asked for. A handle names every row here that it starts,
// the deleted too: a graph composed over several stores reads no graves, so it
// hands the handle on as written, and only the store holding the row can say.
let started = async (graph: Graph, ids: string[]): Promise<string[]> =>
  (await Promise.all(ids.map(async (id) => {
    if (!handled(id)) return [id]
    let hex = SHORT.test(id) ? hexOf(id) : id.toLowerCase()
    let found = await starting(detached(graph.storage), hex)
    return found.length ? found : [id]
  }))).flat()

export let trashDoor = async (
  request: Request,
  graph: Graph,
  directory: boolean,
  drop?: (shas: string[]) => Promise<number>,
  purge: (write: () => void | Promise<void>) => void | Promise<void> = (
    write,
  ) => write(),
  erasing?: Erasing,
): Promise<Response> => {
  let url = new URL(request.url)
  let kernel = request.headers.get('x-yak-kernel') == '1'
  let v = vouchOf(request)
  if (
    !kernel && (directory || !v.person ||
      !['owner', 'editor'].includes(v.level ?? '') ||
      v.roles && graph.scope(appReader(v)).visibility?.entity)
  ) return json({ error: 'NotFound', message: 'no such door' }, 404)
  let read = (
    eids: string[] | undefined,
    page: Parameters<typeof readTrash>[3],
  ) => readTrash(graph, eids, kernel ? undefined : appReader(v), page)
  if (url.pathname == '/trash' && request.method == 'GET') {
    let eids = url.searchParams.getAll('eid')
    return json(
      await read(
        eids.length ? await started(graph, eidsOf(eids)) : undefined,
        trashPage(url),
      ),
    )
  }
  if (
    request.method != 'POST' || !TRASH_DOORS.includes(url.pathname) ||
    (url.pathname.startsWith('/trash/purge') && !kernel)
  ) return json({ error: 'NotFound', message: 'no such door' }, 404)
  let body = await request.json().catch(() => {
    throw new Refused('trash takes a JSON object with id and eids')
  })
  if (!body || typeof body != 'object' || Array.isArray(body)) {
    throw new Refused('trash takes a JSON object with id and eids')
  }
  let { id, eids, groups, resumed } = body as Record<string, unknown>
  let retained = async (id: unknown, eids: unknown): Promise<Trash> => {
    if (typeof id != 'string' || !id) {
      throw new Refused('a retained transaction id is required')
    }
    let entry = (await read(eidsOf(eids), { id }))[0]
    if (!entry) {
      throw new Refused('no such retained transaction for these entities')
    }
    return entry
  }
  let as = (patches: Parameters<Graph['apply']>[0]) =>
    graph.apply(
      signed(patches, writer(request)),
      kernel ? { trusted: true, stamp: false } : {},
    )
  if (url.pathname == '/trash/erase') {
    if (!graph.storage.purgeTrash) {
      throw new Refused('this store cannot erase')
    }
    let { erase } = await import('@yaks/blob/upload-erase')
    let asked = eidsOf(eids)
    // The platform finishing an erase cut off partway, recorded already. What
    // stands again was put back since, so it stays.
    if (kernel && resumed) {
      let back = new Set(
        (await graph.get(asked)).filter((b) => !dead(b))
          .map((b) => b.entity.eid),
      )
      let left = asked.filter((eid) => !back.has(eid))
      return json(await erase(graph, left, as, drop))
    }
    let kept = erasing?.(asked)
    let freed = await erase(graph, asked, as, drop, kept?.record)
    await kept?.finish()
    return json(freed)
  }
  if (url.pathname == '/trash/purge-entities') {
    if (!graph.storage.purgeTrash) {
      throw new Refused('this store cannot purge trash')
    }
    let entities = eidsOf(eids)
    // What server code owns outlives the delete's own cascade. The named copies
    // go last, since they are what finds an erasure cut off here.
    if (directory) await purgeFallen(graph, entities)
    await purge(() => purgeEntities(graph, entities))
    return json({ ok: true })
  }
  if (url.pathname == '/trash/purge') {
    if (!graph.storage.purgeTrash) {
      throw new Refused('this store cannot purge trash')
    }
    let entry = await retained(id, eids)
    await purge(() => graph.storage.purgeTrash!(entry.id))
    return json({ ok: true })
  }
  let entries: Trash[] = []
  if (groups === undefined) entries.push(await retained(id, eids))
  else {
    if (
      id !== undefined || eids !== undefined || !Array.isArray(groups) ||
      !groups.length || groups.length > 20
    ) {
      throw new Refused('restore takes one transaction or up to twenty groups')
    }
    for (let group of groups) {
      entries.push(await retained(group?.id, group?.eids))
    }
  }
  let notices: string[] = []
  let patches = await restoring(graph, entries, {
    notice: (text) => notices.push(text),
  })
  let bundles = patches.length ? await as(patches) : []
  return json({ bundles, notices } satisfies Restored)
}

/** What a host lends its store's trash doors. */
export type TrashHost = {
  graph: () => Graph
  /** the graph as the kernel writes it */
  kernel: () => Graph
  /** whether this store is the directory, whose trash is the kernel's alone */
  directory: () => boolean
  /** vouches the caller, throwing where it may not ask */
  authenticate: (request: Request) => unknown
  /** deletes uploads' bytes, answering how many went */
  drop: (shas: string[]) => Promise<number>
  /** runs a purge as one of the store's own writes */
  purge: (write: () => void | Promise<void>) => void | Promise<void>
  /** where erasures are recorded, if anywhere */
  erasing: () => Erasing | undefined
}

/** The trash doors of one store, over what its host lends. */
export let trashDoors = (host: TrashHost): Route[] =>
  TRASH_DOORS.map((path) => ({
    method: '*',
    path,
    handle: async (request) => {
      let kernel = fromKernel(request)
      if (!kernel) await host.authenticate(request)
      return trashDoor(
        request,
        kernel ? host.kernel() : host.graph(),
        host.directory(),
        host.drop,
        host.purge,
        host.erasing(),
      )
    },
  }))
