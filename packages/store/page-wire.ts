// The `/api/*` wire an app's pages speak, and the translation between it and
// the store's own (@yaks/api's doors). Two wires meet at the app door, and
// they are not the same shape:
//
//   the page      GET  ./api/query?.doc.title~=cake&limit=10
//                 POST ./api/apply  {"entities": [ …bundles… ]}
//                                → {"ok": true, "aliases": {…}, "bundles": […]}
//   the Store     GET  /query?q=<the whole line, escaped once>
//                 POST /apply       [ …bundles… ]
//                                → [ …the batch as applied… ]
//
// The page's half is fixed, and that is the whole reason this file exists: it
// is documented (yaks.app's docs/store.md), it is what ./client.js wraps, and
// every app already deployed imports that client and reads `aliases` off an
// answer. So the store moved and the door translates, rather than every page
// in the world being asked to move with it. yaks.app's kernel and the box's
// `@yaks/store/routes` (./client-routes.ts) both translate with it.
//
// A page that keeps its own copy of the store (@yaks/client) speaks the
// Store's wire through the same door: a bare array in, and the batch as
// applied back, bare, so the stamps the store put on its write reach it.
//
// Only the envelope is translated. The bundles are the same bundles either way
// — `{entity: {eid}, ...components}`, a `$alias` wherever an eid goes — and the
// filter grammar is the same grammar; what differs is that a page writes its
// line as the query string itself and the Store takes it as one parameter, and
// three of the page's riders lost their leading dot on the way over.
import type { Bundle } from '@yaks/graph'
import { tokens } from '@yaks/query'
import * as page from './page-query.ts'

export let lined = (search: string): string => page.lined(search, tokens)
export let lineOf = (url: URL): string | null => page.lineOf(url, tokens)
import { IDEMPOTENCY } from '@yaks/api/log'
import { Refused } from '@yaks/graph/errors'

/** Forward a page's resend identity; an unnamed write lets the store door
 * mint its own identity for that attempt. */
export let resend = (request: Request): Record<string, string> => {
  let key = request.headers.get(IDEMPOTENCY)
  return key ? { [IDEMPOTENCY]: key } : {}
}

/** What a batch minted, by the alias it was written under. */
/// minted([{ entity: { eid: 'e1' }, $alias: 'cake' }]) -> { cake: 'e1' }
export let minted = (applied: Bundle[]): Record<string, string> =>
  Object.fromEntries(
    applied.flatMap((b) =>
      typeof b.$alias == 'string' ? [[b.$alias, b.entity.eid]] : []
    ),
  )

// The alias this door gives a bundle that names no entity: its own
// bookkeeping, never part of the answer.
let NEW = /^\$new\d+$/

// One entry of a batch. A bundle that names no entity is a page saving
// something new — the shape the guide shows first, `apply({doc: {title}})` —
// and the Store takes an alias wherever an eid goes, so it gets one. An alias
// rather than a fresh uuid, because a content-addressed component names its own
// entity (@yaks/blob) and only an alias leaves that decision to the graph.
let bundled = (one: unknown, n: number): Bundle => {
  let held = one as Record<string, unknown>
  return (held?.entity
    ? held
    : { ...held, entity: { eid: `$new${n}` } }) as Bundle
}

/** A page's batch, either way it was sent: the documented `{entities: […]}`
 * envelope, `{bundles: […]}`, or the bare array the Store itself takes.
 * Published callers sending `{change: […]}` are translated at this door. */
export let batched = (body: unknown): Bundle[] => {
  let sent = body as { bundles?: unknown; entities?: unknown; change?: unknown }
  let held = Array.isArray(body)
    ? body
    : sent?.bundles ?? sent?.entities ?? sent?.change
  if (!Array.isArray(held)) {
    throw new Refused(
      '/apply takes {"bundles": [ … ]} — a list of bundles',
    )
  }
  return held.map(bundled)
}

/**
 * The batch as applied, in the wire it was sent in (`sent`, the request's
 * body). A bare array is the Store's own wire and is answered in it: the
 * bundles as applied. The page's envelope is answered with the Store's
 * bundles and the eid each `$alias` the page wrote became (guide §Saving).
 * An alias this door invented for a bundle that named no entity (`bundled`)
 * is left out either way.
 */
export let receipt = (sent: unknown, applied: Bundle[]) => {
  let bundles = applied.map(({ $alias, ...b }) =>
    typeof $alias == 'string' && !NEW.test($alias) ? { ...b, $alias } : b
  )
  return Array.isArray(sent)
    ? bundles
    : { ok: true, aliases: minted(bundles), bundles }
}
