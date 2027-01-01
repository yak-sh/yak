// What anybody may ask about connections: the `@yaks/connections/tools` entry
// point, the implementations behind the `tool: true` declarations in
// ./vocab.json. None answers a credential: `mint` answers the connection a new
// one is kept as (./minting.ts), `need` makes a connection with
// none, and `list` shows the handle where one is kept. Keys and grants arrive
// through trusted code (`connect`), never through a tool's arguments, which a
// graph keeps as the text of a call. A host that lends a caller's reach across
// their spaces gets the tools that work there too.

import { line } from '@yaks/query'
import { argsOf, who } from '@yaks/graph/call'
import { signed } from '@yaks/graph/provenance'
import type { Vault } from '@yaks/secrets'
import { said } from '@yaks/tools/result'
import { CallError } from '@yaks/tools/errors'
import { loadTools, type Runs } from '@yaks/graph/tools'
import { type Ctx, list, need } from './connections.ts'
import { ABOUT, type About, type Integration, known } from './integrations.ts'
import { stepless } from './catalog.ts'
import { holds } from './answers.ts'
import { whyFrom, whyOf } from './why.ts'
import { mintToken } from './minting.ts'
import { CONNECTION, INTEGRATION, MINTED } from './identity.ts'
import { named } from './vocab.ts'
import type { runs as credentials } from './credential-tools.ts'
import type { runs as mailbox } from './gmail-mailbox-tool.ts'
import type { runs as spaces } from './space-tools.ts'

let str = (v: unknown): string => v == null ? '' : String(v)

let strs = (v: unknown): string[] => Array.isArray(v) ? v.map(String) : []

// What was said about a custom integration, each property as given.
let about = (args: Record<string, unknown>): About =>
  Object.fromEntries(
    ABOUT.filter((k) => args[k] != null).map((k) => [k, str(args[k])]),
  )

// Their code is imported by the first call of one, so a host that lends no
// reach never loads it.
let across = (lent: Lent): Runs =>
  Object.fromEntries(
    loadTools(named, async () => {
      let facets = await Promise.all([
        import('./space-tools.ts'),
        import('./credential-tools.ts'),
        import('./gmail-mailbox-tool.ts'),
      ])
      return Object.assign({}, ...facets.map((f) => f.runs(null, lent)))
    }).map((t) => [t.name, t.run]),
  )

/** What minting needs of the host: the vault, and its way out. */
export type Host = {
  vault?: Vault
  fetch?: typeof fetch
  observed?: Ctx['observed']
  report?: (e: unknown) => void
}

/** What a host lends the tools that work across a person's spaces. */
export type Lent = {
  reach:
    & Parameters<typeof spaces>[1]['reach']
    & Parameters<typeof credentials>[1]['reach']
    & Parameters<typeof mailbox>[1]['reach']
}

/** The implementations of the tools ./vocab.ts declares: one graph's own, and
 * with a caller's `reach`, those across their spaces. */
export let runs = (host: Host = {}, options: Partial<Lent> = {}): Runs => ({
  ...options.reach ? across({ reach: options.reach }) : {},
  connection_need: async (call, graph) => {
    let args = argsOf(call)
    let why = whyFrom(args.why)
    let asked = await need(graph.read, {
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
      why,
      task: args.task == null ? undefined : str(args.task),
      keep: Array.isArray(args.keep) ? args.keep : undefined,
      ...about(args),
      image: args.image == null ? undefined : str(args.image),
    }, true)
    // Whoever is asked to connect it reads what wants it; a task says that
    // itself, and one already asked for keeps the reason it has.
    let bare = !why?.does && args.task == null
    let link = bare ? asked.find((b) => b.edge) : undefined
    let [had] = link
      ? await graph.read(line`.entity.eid=${link.entity.eid}&*`)
      : []
    if (bare && (asked[0].secret || link && !whyOf(had)?.does)) {
      throw new CallError(
        'why',
        'Say in why.does what it is for, as the person asked to connect it ' +
          'will read it: "Copies new posts to your News page."',
      )
    }
    // What a person asked for a key with no steps to get it will be missing.
    let name = str(args.integration)
    let i = args.instructions ? undefined : await known(graph.read, name) ??
      asked.find((b) => b[INTEGRATION])?.[INTEGRATION] as
        | Integration
        | undefined
    let missing = i ? stepless(i, str(args.owner)) : ''
    if (!missing) return asked
    let eid = asked.find((b) => !b.edge && !b[INTEGRATION])?.entity.eid
    let [standing] = eid
      ? await graph.read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
      : []
    return holds(standing) ? asked : [...asked, said(call, missing)]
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
      observed: host.observed,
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
