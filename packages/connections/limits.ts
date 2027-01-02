// Where a connection's credential may go, whatever the graph says now. A
// connection's integration and an integration's hosts are ordinary graph data,
// so the vault keeps what they were when the credential was given, and a later
// write reaches nothing more. A person giving a credential again records it
// again; a host this package's own integration gains is reached at once, since
// that comes from code.
//
// Any connection can also be limited to some calls, `METHOD url` with a
// `{slot}` for a segment that varies, so whoever sends through it cannot use
// the service's other calls to copy the key or what it opens. The vault keeps
// that list; the graph's `limited` is a copy to read.

import { parseUrl } from '@yaks/fp'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { handle, secretEids, type Vault } from '@yaks/secrets'
import { CallError } from '@yaks/tools/errors'
import type { Ctx } from './connections.ts'
import { CONNECTION, LIMITED, MINTING } from './identity.ts'
import { type Integration, known, seeds } from './integrations.ts'
import { probeOf } from './answers.ts'
import { hostsOf } from './mint.ts'

/** Where the vault keeps what a connection may mint: beside its key, at an
 * address of its own. */
export let boundsEid = (connection: Eid): Eid =>
  identityEid(MINTING, [connection])

/** Where the vault keeps what a connection's credential was given for. */
export let givenEid = (connection: Eid): Eid =>
  identityEid('given', [connection])

/** What a credential is given for: the integration, the hosts it is sent to,
 * and those that only renew its sign-in or check it. */
export type Reach = {
  integration: string
  hosts: string[]
  endpoints: string[]
}

let reaching = (i: Integration): Reach => ({
  integration: i.name,
  hosts: i.hosts ?? [],
  endpoints: [
    ...new Set(
      [i.token, i.api?.token?.url, probeOf(i)?.url]
        .flatMap((url) => parseUrl(url ?? '')?.host ?? []),
    ),
  ],
})

let record = async (
  vault: Vault,
  connection: Eid,
  key: string,
  i: Integration,
): Promise<Reach> => {
  let reach = reaching(i)
  // It wears the credential's own handle, which says which one it is about: a
  // credential brought back from the trash under another's record has none.
  await vault.seal(givenEid(connection), {
    name: `given:${connection}`,
    handle: key,
    terms: reach,
  })
  return reach
}

let reads = async (vault: Vault, eids: Eid[]) => {
  let rows = await vault.readMany?.(eids)
  return await Promise.all(eids.map((eid) => {
    if (!rows) return vault.read(eid)
    let row = rows.get(eid)
    if (row?.status == 'rejected') throw row.reason
    return row?.value
  }))
}

/** Record that a person gave a connection's credential for integration `i`,
 * in place of what an earlier one was given for. */
export let recordGiven = async (
  vault: Vault,
  connection: Eid,
  i: Integration,
): Promise<void> => {
  await vault.lock(givenEid(connection), async () => {
    let key = await vault.read(connection)
    if (key) await record(vault, connection, key.handle, i)
  })
}

let withBuiltHosts = (i: Integration, reach: Reach): Reach => {
  let built = seeds().find((s) => s.name == i.name)
  if (!built) return reach
  let ours = reaching(built)
  return {
    ...reach,
    hosts: [...reach.hosts, ...ours.hosts],
    endpoints: [...reach.endpoints, ...ours.endpoints],
  }
}

let givenAt = async (
  vault: Vault,
  i: Integration,
  eid: Eid,
  addresses: Eid[],
  writing = false,
): Promise<Reach | undefined> => {
  let [was, ...kept] = await reads(vault, [givenEid(eid), ...addresses])
  let key = kept.find(Boolean)
  if (!key) return reaching(i)
  let reach = was?.terms as Reach | undefined
  if (
    was && (!reach || was.handle != key.handle || reach.integration != i.name)
  ) {
    return undefined
  }
  if (reach && (reach.hosts.length || !i.hosts?.length)) {
    return withBuiltHosts(i, reach)
  }
  if (writing) return record(vault, eid, key.handle, i)
  // Only writers take a lock. Re-read under it, so a decision to record the
  // first hosts cannot overwrite terms another sign-in has since recorded.
  return vault.lock(
    givenEid(eid),
    () => givenAt(vault, i, eid, addresses, true),
  )
}

/** What a connection's credential was given for, or undefined where the row now
 * names another integration or another secret. One with no record yet is
 * recorded as it stands, and one given with no hosts takes the first named. */
export let givenFor = async (
  vault: Vault,
  i: Integration,
  b: Bundle,
): Promise<Reach | undefined> => {
  let { eid } = b.entity
  let addresses = secretEids(String((b.secret as Comp | undefined)?.name))
  if (addresses.includes(eid)) return await givenAt(vault, i, eid, addresses)
}

/** The hosts a connection's credential may be sent to now: `hostsOf`, but none
 * once it names another integration than its credential was given for, and
 * never a host its integration gained since. `b` carries its `secret`. */
export let reachOf = async (
  vault: Vault,
  i: Integration | undefined,
  b: Bundle,
): Promise<string[]> => {
  let hosts = hostsOf(i, b)
  if (!i) return hosts
  let given = await givenFor(vault, i, b)
  return hosts.filter((h) => given?.hosts.includes(h))
}

/** Whether a connection's credential may go to `host` to be renewed or
 * checked: a host it is sent to, or an endpoint its integration named when it
 * was given. */
export let renewsAt = async (
  vault: Vault,
  i: Integration,
  b: Bundle,
  host: string,
): Promise<boolean> => {
  let given = await givenFor(vault, i, b)
  return !!given && [...given.hosts, ...given.endpoints].includes(host)
}

/** Record what every credential kept before these records was given for, as
 * the graph stands, once for a vault. */
export let recordKept = async (
  c: Pick<Ctx, 'vault'> & { graph: Pick<Ctx['graph'], 'read'> },
): Promise<void> => {
  let held = await c.graph.read(line`.${CONNECTION}&.secret.value&*`)
  if (!held.length) return
  let done = identityEid('given', [])
  if (await c.vault.read(done)) return
  for (let b of held) {
    let name = String((b[CONNECTION] as Comp).integration)
    let i = await known(c.graph.read, name)
    if (i) await givenFor(c.vault, i, b)
  }
  await c.vault.seal(done, { name: 'given', handle: handle(), terms: {} })
}

/** Why a credential limited to some calls is handed to no keeper. */
export let VAULTED: string =
  'a credential limited to some calls is kept only in the vault: nothing ' +
  'would hold it to them anywhere else'

/** Where the vault keeps the calls a connection is limited to. */
export let limitsEid = (connection: Eid): Eid =>
  identityEid(LIMITED, [connection])

/** Every address the vault keeps something of a connection at: its credential,
 * what that was given for, the calls it is limited to and what it may mint. */
export let vaultEids = (connection: Eid): Eid[] => [
  connection,
  givenEid(connection),
  limitsEid(connection),
  boundsEid(connection),
]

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
      let to = parseUrl(address ?? '')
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

/** Take a connection's limit off, so its credential goes on any call again:
 * its owner's act, as `limitCalls` is. The vault's list goes first, so a
 * failure in between leaves the connection sent nowhere. */
export let unlimitCalls = async (
  c: Ctx,
  connection: Eid,
): Promise<Bundle[]> => {
  await c.vault.drop(limitsEid(connection))
  return c.graph.apply([{ entity: { eid: connection }, [LIMITED]: null }])
}

/** Where the vault keeps the tools an MCP server's person switched on. */
export let toolsEid = (server: Eid): Eid => identityEid('mcp_tools', [server])

/** The tools each of `servers` may offer, as the vault keeps them: null for
 * every tool, undefined where nothing was kept. */
export let toolsOf = async (
  vault: Vault,
  servers: Eid[],
): Promise<(string[] | null | undefined)[]> =>
  (await reads(vault, servers.map(toolsEid))).map((row) => {
    let tools = row?.terms?.tools
    return Array.isArray(tools)
      ? tools.map(String)
      : tools === null
      ? null
      : undefined
  })

/** Keep the tools a server may offer, null for every one. The graph's
 * `mcp_server.allow` narrows them and never widens them. */
export let keepTools = (
  vault: Vault,
  server: Eid,
  tools: string[] | null,
): Promise<void> | void =>
  vault.seal(toolsEid(server), {
    name: `mcp_tools:${server}`,
    handle: handle(),
    terms: { tools },
  })
