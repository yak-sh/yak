// What a graph looks like from here: the structural shapes the two plugins in
// this package need, and deliberately not an import of
// {@link https://jsr.io/@yaks/graph | @yaks/graph}'s own — each of these is one
// of those, and passes wherever one is asked for.
//
// The dependency between the two packages runs one direction, and this is the
// leaf end of it: @yaks/sql reads a human id (`B-7` is the book numbered 7)
// with this package's `parse`, and @yaks/graph is built over @yaks/sql, so
// @yaks/graph sits above this package. @yaks/match states the same thing about
// a bundle for the same reason.

import type { VocabDoc } from '@yaks/vocab'

/** An entity's id: a client-minted string (a uuid, or a content hash). */
export type Eid = string

/** An entity's identity: the eid, and the number this package's plugin gives
 * it in the series of its prefix. */
export type Entity = {
  eid: Eid
  num?: number | null
  prefix?: string | null
}

/** A bundle: the identity under `entity`, every component under its own name,
 * properties inside, plus the `$`-prefixed requests that ride beside them. */
export type Bundle = {
  entity: Entity
  [comp: string]:
    | Record<string, unknown>
    | null
    | boolean
    | string
    | undefined
}

/** A transaction, as these plugins use one: read entities by id, or by query,
 * the deleted too where `graves` asks for them, and only `comps` where named.
 * `read` is a method so a graph's reader, which takes only a line (@yaks/query
 * `line`), stands in for it: this package sits below @yaks/query, and the text
 * it reads holds only ids and numbers it has parsed. */
export type Tx = {
  /** the entities, with only `comps` (and their `entity` row) where named */
  get: (eids: Eid[], comps?: string[]) => Bundle[] | Promise<Bundle[]>
  read(
    query: string,
    opts?: { graves?: boolean },
    comps?: string[],
  ): Bundle[] | Promise<Bundle[]>
}

/** A graph plugin, narrowed to what this package contributes: a vocabulary,
 * the `$` requests it answers, one write hook, and the door that turns an id a
 * person typed into an eid. */
export type Plugin = {
  name: string
  vocab?: VocabDoc[]
  requests?: string[]
  hooks?: {
    cascade?: (bundles: Bundle[], tx: Tx) => Bundle[] | Promise<Bundle[]>
  }
  address?: (
    tx: Tx,
    ids: string[],
  ) =>
    | Map<string, Eid | Eid[] | null>
    | Promise<Map<string, Eid | Eid[] | null>>
}
