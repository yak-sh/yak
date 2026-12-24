// Where a connection's credential may go, whatever the graph says now. A
// connection's integration and an integration's hosts are ordinary graph data,
// so for a credential that can mint others the vault keeps what they were when
// its owner allowed it (./minting.ts), and a later write reaches nothing more.
//
// Any connection can also be limited to some calls, `METHOD url` with a
// `{slot}` for a segment that varies, so whoever sends through it cannot use
// the service's other calls to copy the key or what it opens. The vault keeps
// that list; the graph's `limited` is a copy to read.

import type { Bundle, Eid } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { handle, type Vault } from '@yaks/secrets'
import { CallError } from '@yaks/tools/errors'
import type { Ctx } from './connections.ts'
import { CONNECTION, LIMITED, MINTING } from './identity.ts'
import { type Integration, known } from './integrations.ts'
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

/** Why a credential limited to some calls is handed to no keeper. */
export let VAULTED: string =
  'a credential limited to some calls is kept only in the vault: nothing ' +
  'would hold it to them anywhere else'

/** Where the vault keeps the calls a connection is limited to. */
export let limitsEid = (connection: Eid): Eid =>
  identityEid(LIMITED, [connection])

/** The only calls a connection's credential may be sent on, or undefined for
 * one with no limit. The vault's list holds whether or not the graph still
 * marks the connection, and one marked whose list the vault lacks has none. */
export let callsOf = async (
  vault: Vault,
  b: Bundle,
): Promise<string[] | undefined> => {
  let calls = (await vault.read(limitsEid(b.entity.eid)))?.terms?.calls
  if (Array.isArray(calls)) return calls.map(String)
  return b[LIMITED] ? [] : undefined
}

/** Calls as somebody wrote them, refused where one is not `METHOD url` over
 * https on one of `hosts`. */
export let callable = (said: unknown, hosts: readonly string[]): string[] => {
  if (!Array.isArray(said) || !said.length) {
    throw new CallError('calls', 'calls is a list naming at least one')
  }
  return [
    ...new Set(said.map((call) => {
      let [method, address, ...more] = String(call).trim().split(/\s+/)
      let to = URL.parse(address ?? '')
      if (
        !/^[A-Z]+$/.test(method) || !to || more.length ||
        to.protocol != 'https:' || to.username || to.password ||
        /[?#]/.test(address)
      ) {
        throw new CallError(
          'calls',
          `${call} is not a call: write METHOD https://host/path, with a ` +
            '{slot} for each segment that varies and no query',
        )
      }
      try {
        decodeURIComponent(to.pathname)
      } catch {
        throw new CallError('calls', `${call} has a path nothing can decode`)
      }
      if (!hosts.includes(to.host)) {
        throw new CallError(
          'calls',
          `${to.host} is not a host this credential is sent to: ${
            hosts.join(', ') || 'none is named yet'
          }`,
        )
      }
      return `${method} ${address}`
    })),
  ]
}

/** Keep a connection's limit in the vault, and answer the graph's copy for the
 * caller to write. */
export let limiting = async (
  vault: Vault,
  connection: Eid,
  calls: string[],
): Promise<Bundle> => {
  await vault.seal(limitsEid(connection), {
    name: `${LIMITED}:${connection}`,
    handle: handle(),
    terms: { calls },
  })
  return { entity: { eid: connection }, [LIMITED]: { calls } }
}

/** Limit a connection to these calls, replacing any limit it had. It is the
 * owner's act alone: a host calls it where the owner gave the credential, or
 * has checked it is them, and `c.graph` writes trusted. */
export let limitCalls = async (
  c: Ctx,
  connection: Eid,
  said: unknown,
): Promise<Bundle[]> => {
  let [b] = await c.graph.read(
    line`.entity.eid=${connection}&.${CONNECTION}`,
  )
  if (!b) throw new CallError('connection', `no connection ${connection}`)
  let { integration, keep } = b[CONNECTION] as {
    integration?: string
    keep?: unknown[]
  }
  if (keep?.length) throw new CallError('keep', VAULTED)
  let i = await known(c.graph.read, String(integration))
  return c.graph.apply([
    await limiting(c.vault, connection, callable(said, i?.hosts ?? [])),
  ])
}
