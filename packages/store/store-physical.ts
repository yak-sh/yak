// What a Store answers its inspection from (./store-inspect.ts asks
// it): counts and timings, never rows or SQL.

import { refuse } from '@yaks/api'
import { Refused } from '@yaks/graph/errors'
import {
  bindStorage,
  deletions,
  identity,
  inspect as size,
  requirements,
} from '@yaks/sqlite'
import { mainTables } from '@yaks/sqlite/physical'
import type { Driver } from '@yaks/sql'
import type { Event } from '@yaks/trace'
import type { Inspection } from './store-inspect.ts'
import { KV, type ShapeOf, slotsOf } from './store-schema.ts'
import { versions } from '@yaks/platform/config'
import type { StoreKind } from './store-words.ts'

/** An unopened Store reads its layout from the declarations it already holds. */
export let retained = (
  db: Driver,
  kind: StoreKind,
  dormant: boolean,
  shapeOf: ShapeOf,
): Inspection['state'] => {
  let tables = mainTables(db)
  let metadata = tables.some((r) => r.name == KV)
  if (dormant && metadata) {
    let { read } = slotsOf(() => db)
    let shape = shapeOf(
      kind,
      read('vocab'),
      requirements(db).includes(versions.use),
    )
    bindStorage(db, shape.vocab)
  }
  if (dormant) return 'trashed'
  if (!tables.some((r) => r.name == 'entity')) {
    return metadata ? 'empty' : 'never_loaded'
  }
}

/** Physical inspection needs no graph boot, including while an app is in
 * the trash. A seq asks for graph execution and is handled by the active Store. */
export let physical = (
  db: Driver,
  at: URLSearchParams,
): Inspection | undefined => {
  if (at.has('since') || at.has('until')) {
    return {
      deletions: deletions(db, {
        since: at.get('since') ?? '',
        until: at.get('until') ?? '',
        after: at.has('after') ? Number(at.get('after')) : undefined,
        eids: at.get('eids') == '1',
      }),
    }
  }
  let eid = at.get('eid')
  if (eid) return { identity: identity(db, eid) }
  if (!at.has('seq')) return { physical: size(db) }
}

/** The answer to an inspection, or nothing where it asks for the graph. The
 * host says which version of its code is running. */
export let physicalAnswer = (version: () => unknown) =>
(
  db: Driver,
  at: URLSearchParams,
  state?: Inspection['state'],
): Response | undefined => {
  try {
    let shown = physical(db, at)
    if (!shown) return
    return Response.json({
      ...shown,
      ...(state ? { state } : {}),
      ...(shown.physical ? { running: { version: version() } } : {}),
    })
  } catch (e) {
    if (e instanceof RangeError) return refuse(new Refused(e.message))
    throw e
  }
}

// Pipeline totals include their plugin hooks already; audit and effect spans
// are outside the dry-run phase contract. Repeated gathers/transactions add up.
export let phases = (spans: readonly Event[]): Record<string, number> => {
  let out: Record<string, number> = {}
  for (let span of spans) {
    if (
      span.kind != 'phase' || span.stage != 'end' ||
      span.package != '@yaks/graph' || span.plugin ||
      span.name == 'audit' || span.name == 'effect'
    ) continue
    out[span.name] = (out[span.name] ?? 0) + span.duration!
  }
  return out
}
