// `mcp_connect` and `mcp_remove`: the MCP servers a person connects in a space,
// whose tools that space's Operator then uses. A key or a sign-in is given on
// the person's connections page, never through a tool's arguments.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { refuse } from '@yaks/tools/arguments'

/** A space a call named, once its caller was admitted. */
export type SpaceAt = { eid: string; slug: string }

/** A list a server offers the person's Operator page: the tool that answers
 * its rows, and whether they wait on the person. */
export type ServerList = {
  title: string
  tool: string
  args: Record<string, unknown>
  waits: boolean
}

/** What a call says of a server; what it leaves out stays as it was. */
export type Configured = {
  url: string
  name?: string
  /** the space whose tunnel goes to the machine the server runs on */
  machine?: string
  client_id?: string
  header?: string
  enabled?: boolean
  everyone?: boolean
  allow?: string[]
  lists?: ServerList[]
  mentions?: string | null
}

/** What a host lends these tools, as their `reach` option. */
export type Reach = {
  /** Admit the caller to the space the call names, or refuse them; `write`
   * asks for a writer's seat. */
  space: (
    args: Comp,
    write?: boolean,
  ) => Promise<{ space: SpaceAt; who: { role: string | null } }>
  servers: {
    /** whether this channel reaches the person's servers at all */
    reached: boolean
    /** the space at a slug, whose tunnel goes to a machine */
    machine: (slug: string) => Promise<SpaceAt | null>
    /** connect a server in a space, or change one, answering how it stands */
    configure: (space: SpaceAt, said: Configured) => Promise<Comp>
    /** move a server to the trash, by its id */
    remove: (id: string) => Promise<unknown>
    /** the page a removed server is brought back from */
    page: string
  }
}

// The lists as mcp_connect takes them: none said leaves them, and each said
// replaces them all.
let offered = (said: unknown): { lists?: ServerList[] } => {
  if (!Array.isArray(said)) return {}
  return {
    lists: said.map((l: Record<string, unknown>) => {
      let { title, tool, args, waits } = l ?? {}
      if (!String(title ?? '').trim() || !String(tool ?? '').trim()) {
        throw refuse('arguments', 'Each list says its title and its tool.')
      }
      if (args != null && (typeof args != 'object' || Array.isArray(args))) {
        throw refuse('arguments', 'A list’s args is an object.')
      }
      return {
        title: String(title).trim(),
        tool: String(tool).trim(),
        args: (args ?? {}) as Record<string, unknown>,
        waits: waits === true,
      }
    }),
  }
}

let saying = (body: string, value?: Comp): Bundle[] => [{
  entity: { eid: '$said' },
  content: { body },
  ...value ? { output: { value } } : {},
}]

/** The implementations of the tools ./space.vocab.json declares. */
export let runs = (_host: unknown, { reach }: { reach: Reach }): Runs => ({
  mcp_connect: async (call) => {
    let args = argsOf(call)
    let { servers } = reach
    if (!servers.reached) {
      throw refuse(
        'access',
        'This channel cannot connect personal MCP servers.',
      )
    }
    let on = typeof args.machine == 'string'
      ? await servers.machine(args.machine)
      : undefined
    if (on === null) {
      throw refuse('missing', `No space is called ${args.machine}.`)
    }
    // A server on a machine is connected in the space whose tunnel goes
    // there; any other, in the space the call names or is in.
    let { space, who } = on
      ? { space: on, who: null }
      : await reach.space(args, true)
    let owns = on != null || who?.role == 'owner'
    if (args.for == 'everyone' && !owns) {
      throw refuse(
        'access',
        `Only an owner of ${space.slug} connects a server for everyone in it; connect it for: 'me'.`,
      )
    }
    return saying(
      '',
      await servers.configure(space, {
        ...typeof args.name == 'string' ? { name: args.name } : {},
        url: String(args.url),
        ...on ? { machine: on.eid } : {},
        ...typeof args.client_id == 'string'
          ? { client_id: args.client_id }
          : {},
        ...typeof args.header == 'string' ? { header: args.header } : {},
        ...typeof args.enabled == 'boolean' ? { enabled: args.enabled } : {},
        ...args.for == 'everyone' || args.for == 'me'
          ? { everyone: args.for == 'everyone' }
          : owns
          ? {}
          : { everyone: false },
        ...Array.isArray(args.allow) ? { allow: args.allow.map(String) } : {},
        ...offered(args.lists),
        ...typeof args.mentions == 'string'
          ? { mentions: args.mentions.trim() || null }
          : {},
      }),
    )
  },

  mcp_remove: async (call) => {
    let { servers } = reach
    if (!servers.reached) {
      throw refuse('access', 'This channel cannot remove personal MCP servers.')
    }
    await servers.remove(String(argsOf(call).server).replace(/^mcp:/, ''))
    return saying(
      `The MCP server is in the trash, with its tools and lists. ${servers.page} brings it back.`,
    )
  },
})
