// The lists the MCP servers a host of a person's own is signed in to offer
// beside their conversation (./lists-reader.ts), over that host's `mcp_server`
// rows and the sign-ins its harness keeps for them (`yak auth`).
import { type Asked, outOf } from '@yaks/connections/mcp'
import { signins } from '@yaks/connections'
import type { Bundle, Comp } from '@yaks/graph'
import type { Host as Machine } from '@yaks/host'
import { connect, MCPAuthorizationRequired, MCPError } from '@yaks/mcp-client'
import { type GraphServer, serverOf } from '@yaks/mcp-client/servers'
import type { Host } from '@yaks/platform/host'
import { line } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import { within } from '@yaks/workerd/defects'
import { type ListsReads, listsReads } from './lists-reader.ts'

// What stopped a call, as the person reads it. A server of theirs that is
// away or wants a sign-in is no fault of this host's.
let stopped = ({ label }: GraphServer, e: unknown): unknown =>
  e instanceof MCPAuthorizationRequired
    ? refuse('access', `Run yak auth on this computer to sign in to ${label}.`)
    : e instanceof MCPError
    ? refuse('unavailable', `${label}: ${e.message}`)
    : e

/** The lists of the person whose host this is. */
export let boxLists = (
  host: Pick<Machine, 'graph' | 'vault' | 'fetch' | 'report'>,
): ListsReads<Host> => {
  let { graph, vault } = host
  // A server with no owner was connected on this host, which is one person's.
  let servers = async (person: string) =>
    (await graph.read('.mcp_server&*')).filter((b: Bundle) => {
      let { owner } = b.mcp_server as Comp
      return !owner || owner == person
    })
  let calls = async (
    at: string,
    asks: { name: string; args: Record<string, unknown> }[],
  ): Promise<Asked[]> => {
    let [row] = await graph.read(
      line`.entity.eid=${at.slice('mcp:'.length)}&.mcp_server&*`,
    )
    let found = row && serverOf(row)
    if (!found) throw refuse('missing', 'This server is not connected.')
    let signin = signins({ g: graph, vault, fetch: host.fetch })
    let c = connect(found.server, {
      fetch: host.fetch,
      token: async (s) => await signin.key(found.id, s.url) ?? null,
    })
    try {
      return await Promise.all(
        asks.map(({ name, args }) =>
          c.call(name, args).then(
            (reply) => ({ out: outOf(reply) }),
            (e) => ({ error: stopped(found, e) }),
          )
        ),
      )
    } finally {
      await c.close().catch(() => {})
    }
  }
  let reads = listsReads<Host>({
    directory: () => ({
      listings: async (person) => {
        let [mine, lists] = await Promise.all([
          servers(person),
          graph.read('.mcp_list&*'),
        ])
        return { servers: mine, lists }
      },
    }),
    reading: () => ({
      mentionServers: async (person) =>
        (await servers(person)).filter((b) => b.mentions),
    }),
    runConnectedCommands: (_ctx, at, asks) => calls(at, asks),
    runConnectedCommand: async (_ctx, at, name, args) => {
      let [r] = await calls(at, [{ name, args }])
      if ('error' in r) throw r.error
      return { ...r.out, heard: true }
    },
  })
  // What a read catches and draws around is told to this host's reporter.
  let told = <T>(run: () => T) =>
    within({}, { request: 'lists' }, run, undefined, {
      report: (error, tags) =>
        host.report?.(error, { tags: tags as Record<string, string> }),
    })
  return {
    ...reads,
    listingOf: async (...asked) => {
      let { read, ...listing } = await reads.listingOf(...asked)
      return { ...listing, read: (wait) => told(() => read(wait)) }
    },
    listsOf: (...asked) => told(() => reads.listsOf(...asked)),
  }
}
