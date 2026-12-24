// What anybody may ask about connections: the `@yaks/connections/tools` entry
// point, the implementations behind the `tool: true` declarations in
// ./vocab.json. None answers a credential: `mint` answers the connection a new
// one is kept as (./minting.ts), `need` makes a connection with
// none, and `list` shows the handle where one is kept. Keys and grants arrive
// through trusted code (`connect`), never through a tool's arguments, which a
// graph keeps as the text of a call.

import { argsOf, who } from '@yaks/graph/call'
import { signed } from '@yaks/graph/provenance'
import type { Vault } from '@yaks/secrets'
import { said } from '@yaks/tools/result'
import { CallError } from '@yaks/tools/errors'
import type { Runs } from '@yaks/graph/tools'
import { list, need } from './connections.ts'
import { ABOUT, type About } from './integrations.ts'
import { whyFrom } from './why.ts'
import { mintToken } from './minting.ts'
import { CONNECTION, MINTED } from './identity.ts'

let str = (v: unknown): string => v == null ? '' : String(v)

let strs = (v: unknown): string[] => Array.isArray(v) ? v.map(String) : []

// What was said about a custom integration, each property as given.
let about = (args: Record<string, unknown>): About =>
  Object.fromEntries(
    ABOUT.filter((k) => args[k] != null).map((k) => [k, str(args[k])]),
  )

/** What minting needs of the host: the vault, and its way out. */
export type Host = {
  vault?: Vault
  fetch?: typeof fetch
  report?: (e: unknown) => void
}

/** The implementations of the tools ./vocab.json declares. */
export let runs = (host: Host = {}): Runs => ({
  connection_need: (call, graph) => {
    let args = argsOf(call)
    return need(graph.read, {
      app: args.app == null ? undefined : str(args.app),
      owner: str(args.owner),
      integration: str(args.integration),
      scopes: strs(args.scopes),
      hosts: Array.isArray(args.hosts) ? strs(args.hosts) : undefined,
      fields: Array.isArray(args.fields) ? args.fields : undefined,
      each: args.each == true,
      binding: args.binding == null ? undefined : str(args.binding),
      separate: args.separate == true,
      direct: args.direct == null ? undefined : args.direct == true,
      why: whyFrom(args.why),
      task: args.task == null ? undefined : str(args.task),
      keep: Array.isArray(args.keep) ? args.keep : undefined,
      ...about(args),
      image: args.image == null ? undefined : str(args.image),
    }, true)
  },

  connection_mint: async (call, graph) => {
    if (!host.vault) throw new CallError('unavailable', 'no vault is kept here')
    let args = argsOf(call)
    let made = await mintToken({
      graph: {
        read: graph.read,
        apply: (b) => graph.apply(signed(b, who(call)), { trusted: true }),
      },
      vault: host.vault,
      fetch: host.fetch,
      report: host.report,
    }, {
      from: str(args.from),
      for: str(args.for),
      permissions: strs(args.permissions),
      accounts: strs(args.accounts),
      expires: args.expires == null ? undefined : str(args.expires),
      hosts: args.hosts == null ? undefined : strs(args.hosts),
      calls: args.calls == null ? undefined : strs(args.calls),
      keep: Array.isArray(args.keep) ? args.keep : undefined,
    })
    let { integration } = made[CONNECTION] as { integration: string }
    let { hosts, expires } = made[MINTED] as {
      hosts: string[]
      expires?: string
    }
    let { eid } = made.entity
    return [
      { entity: { eid }, [CONNECTION]: { integration } },
      said(
        call,
        `Connection ${eid} holds the new ${integration} credential, sent only ` +
          `to ${hosts.join(', ')}${expires ? `, until ${expires}` : ''}.`,
      ),
    ]
  },

  connection_list: (call, graph) => list(graph.read, str(argsOf(call).owner)),
})
