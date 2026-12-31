// The names a graph consumer reads: the integration an address names, and the
// components a connection, an app's use of one and a task's ask for one are, without loading the
// seed installer or connection actions. Views and graph consumers resolve the
// same stored id.
import type { Eid } from '@yaks/graph/bundle'
import { identityEid } from '@yaks/graph/identity'

export let INTEGRATION = 'integration'
export let CONNECTION = 'connection'
export { USES } from '@yaks/edge'
export let ASKS = 'asks'
/** Why a person is asked, worn by whatever asks: an app's `uses` link, or a
 * host's own request (./why.ts). */
export let WHY = 'why'
/** The mark on a connection whose brokered grant is held for the account
 * that approved it (@yaks/connections `settle`). */
export let APPROVING = 'approving'
/** What a person lets be minted from a connection, and what a minted one was
 * minted as (./minting.ts). Only the host writes either. */
export let MINTING = 'minting'
export let MINTED = 'minted'
/** The calls a connection is held to (./limits.ts). Only the host writes it. */
export let LIMITED = 'limited'
/** The marks the newest call through a connection leaves: its service took
 * the credential, or refused it (./answers.ts). */
export let ANSWERED = 'answered'
export let REFUSED = 'refused'

/** The mark every change to the host's catalog moves (./graph.ts
 * `catalogMoves`), and the one entity that wears it. */
export let CATALOG_MOVED = 'catalog_moved'
export let catalogEid: Eid = identityEid(CATALOG_MOVED, [])

/** An integration's entity: one name identifies one integration. */
export let integrationEid = (name: string): Eid =>
  identityEid(INTEGRATION, [name])
