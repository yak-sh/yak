// Where a connection's credential may go, whatever the graph says now. A
// connection's integration and an integration's hosts are ordinary graph data,
// so for a credential that can mint others the vault keeps what they were when
// its owner allowed it (./minting.ts), and a later write reaches nothing more.

import type { Bundle, Eid } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { Vault } from '@yaks/secrets'
import { MINTING } from './identity.ts'
import type { Integration } from './integrations.ts'
import { hostsOf } from './mint.ts'

/** Where the vault keeps what a connection may mint: beside its key, at an
 * address of its own. */
export let boundsEid = (connection: Eid): Eid =>
  identityEid(MINTING, [connection])

/** The hosts a connection's credential may be sent to now: `hostsOf`, and for
 * one that mints, none once it names another integration, and never a host
 * its integration gained since. */
export let reachOf = async (
  vault: Vault,
  i: Integration | undefined,
  b: Bundle,
): Promise<string[]> => {
  let hosts = hostsOf(i, b)
  if (!b[MINTING]) return hosts
  let terms = (await vault.read(boundsEid(b.entity.eid)))?.terms
  let sent = terms?.integration == i?.name ? terms?.sent : undefined
  return Array.isArray(sent) ? hosts.filter((h) => sent.includes(h)) : []
}
