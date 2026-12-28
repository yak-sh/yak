// The commands an app declares (T-32685, T-34541): the tool entries of the
// `vocab.json` a deploy handed its store (@yaks/tools/declared) and the two tools each word it holds is
// worth (@yaks/connector/app-commands), read back here and run through the platform's `command`
// tool. tools.ts owns the tools the platform has; this owns the verbs a
// person's own app grew.
//
// They are not MCP tools, and that is the whole shape of this file (T-34541).
// A directory snapshots `tools/list` when a connector is submitted and serves
// that snapshot forever — only `tools/call` reaches us
// (developers.openai.com/plugins/deploy/app-review). So a tool list that moves
// with whose token arrived, or with what somebody deployed this morning, is a
// list the published connector can never match: a name in the snapshot that is
// not here breaks the call, and a name here that is not in the snapshot is
// never offered. The roster is therefore fixed — the same names for everybody,
// signed in or not — and an app's own verbs ride inside two of them:
// `commands` lists them with their arguments, `command` runs one. Jeff,
// 2026-09-06: "maybe we could have some custom 'commands' and those get added,
// and then we just have tools for calling commands?"
//
// A command is a template, never code: its `apply` bundle or `query` line is
// filled from the call's arguments and sent through the app's ordinary doors
// with the caller vouched (apps.ts `acting`), so admission, `created.by` and
// every refusal are a page's. Code commands — an app's own Worker answering a
// call — wait on Workers for Platforms dispatch (T-32345).
//
// Which commands a caller sees is which apps they can reach: every app in
// every space they belong to. Past those come the apps they use as a customer
// (@yaks/selling/customers), with the commands each opens to them, and any app
// they name as <space>/<app>, which opens the same ones at its own address.
// Using a page is enough to be a customer, so an app of somebody else's is
// unasked listed by its address and command names alone, and its own words are
// read and its commands run only where the call names it.
import {
  addressed,
  CONNECTION,
  grantsOf,
  type Kind,
  request,
  requests,
  sendable,
} from '@yaks/connections'
import { reaches } from '@yaks/connections/connected-mcp'
import { admit, type Caller, Refused, usable } from '@yaks/egress'
import type { Bundle, Comp } from '@yaks/graph'
import type { Level } from '@yaks/member'
import type { Calls, Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { line } from '@yaks/query'
import type { Tool } from '@yaks/session'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import type { AppReach, ReachCtx, Reached } from './app-reach.ts'
import type { Command, CommandAnswer, CommandReach } from './command-pool.ts'

/** A signed-in caller of the pool. */
export type SourceCtx<E> = ReachCtx & {
  env: E
  who?: Calls['who'] & { space?: string | null; spaceEid?: string | null }
  /** whether this channel reaches the person's own servers */
  remote?: boolean
  /** the app whose code is calling, as the person using it */
  app?: { space: Space; app: App; level?: Level | null }
  ahead?: (space: Space, who: Who) => void
}

/** Any caller of the pool: one signed out reaches it through an app. */
export type Pooled<E> = Omit<SourceCtx<E>, 'person'> & { person: string | null }

/** The tools an integration built into a host offers through a connection,
 * beside `request`. */
export type Built<E> = (
  env: E,
  ctx: Pooled<E>,
  space: Space,
  held: Bundle,
) => Promise<Tool[]>

type Source<C, L> = {
  list: (ctx: C, said: string) => Promise<L[]>
  run: (
    ctx: C,
    said: string,
    name: string,
    args: Record<string, unknown>,
  ) => Promise<CommandAnswer>
}

/** What a host lends the command pool. */
export type SourceHost<E, C> = {
  reach: AppReach<C>
  connections: (env: E) => Parameters<typeof usable>[0]
  egress: (env: E, app: string) => Parameters<typeof admit>[0]
  /** the app services a person connected (@yaks/selling/service-call) */
  services: Source<C, Command>
  /** their MCP servers (@yaks/connections/connected-mcp) */
  servers: Source<C, Command & { by?: unknown; spends?: unknown }>
  /** the built-in integrations' tools by integration, each loaded when asked */
  built: Record<string, () => Promise<Built<E>>>
  invoke: (
    env: E,
    one: Parameters<CommandReach['invoke']>[0],
    name: string,
    args: Comp,
  ) => Promise<CommandAnswer>
}

/** The command pool as a host lends it to each caller. */
export let commandSources = <E extends Host, C extends SourceCtx<E>>(
  host: SourceHost<E, C>,
): (ctx: Pooled<E>) => CommandReach<Reached> => {
  let personal = (ctx: Pooled<E>): C => {
    if (ctx.person == null) {
      throw refuse('access', 'Sign in to use what you connected')
    }
    return ctx as unknown as C
  }

  // Whose connections a caller sends through: their own where the channel
  // reaches the person's sources (connected-mcp.ts `reaches`), and a space's
  // for its owner in a context naming that space. An app's code sends through
  // those the app uses that its caller may call out through (`usable`): the
  // connections its space allowed it and those its person granted it.
  let owners = async (ctx: Pooled<E>): Promise<string[]> => {
    if (ctx.app) {
      return (await usable(host.connections(ctx.env), callerOf(ctx, ctx.app)))
        .map((r) => String((r.connection[CONNECTION] as Comp).owner))
    }
    let actor = personal(ctx)
    let { person, who } = actor
    let named = who?.spaceEid ??
      (who?.space ? (await ctx.dir.space(who.space))?.eid : undefined)
    let space = named &&
      await ctx.dir.role({ eid: named }, person) == 'owner'
    return [...reaches(actor) ? [person] : [], ...space ? [named!] : []]
  }

  // The space keeping the connection `said` names, for its owner. A person's
  // connector lists no space's connections, but a request that names one is
  // made by their seat there, as a space's MCP server is reached
  // (connected-mcp.ts `spaceOf`). A credential narrowed to a space stays in it.
  let keeping = async (ctx: Pooled<E>, said: string): Promise<string[]> => {
    let eid = addressed(said)?.rest
    if (!eid || ctx.app) return []
    let actor = personal(ctx)
    if (!reaches(actor) || await ctx.dir.narrowedTo()) return []
    let [held] = await host.connections(ctx.env).graph.read(
      line`.entity.eid=${eid}&.${CONNECTION}`,
    )
    let owner = held && String((held[CONNECTION] as Comp).owner)
    return owner && owner != actor.person &&
        await ctx.dir.role({ eid: owner }, actor.person) == 'owner'
      ? [owner]
      : []
  }

  // The app's code calling, as the egress vouches for it: the person using the
  // app and what they hold on it.
  let callerOf = (
    ctx: Pooled<E>,
    a: NonNullable<Pooled<E>['app']>,
  ): Caller => ({
    app: a.app.eid,
    level: a.level ?? null,
    person: ctx.person,
  })

  // An app's call through one of its connections, admitted and counted on the
  // app's link as a call through ./api/fetch is (@yaks/egress `admit`): a link
  // at its cap, or one the caller may not call out through, refuses it.
  let admitted = async (ctx: Pooled<E>, said: string) => {
    if (!ctx.app) return
    try {
      await admit(
        host.egress(ctx.env, ctx.app.app.eid),
        callerOf(ctx, ctx.app),
        addressed(said)!.rest,
      )
    } catch (e) {
      if (e instanceof Refused) throw refuse('access', e.message)
      throw e
    }
  }

  // The space a caller works in, for a built-in tool that speaks for it: the
  // app's, the one its credential names, else the person's own.
  let workingIn = async (ctx: Pooled<E>): Promise<Space> =>
    ctx.app?.space ??
      (ctx.who?.space ? await ctx.dir.space(ctx.who.space) : null) ??
      await ctx.dir.own(personal(ctx).person)

  // The built-in tools of the connection at `at`, where its integration has any.
  let builtIn = async (ctx: Pooled<E>, at: string): Promise<Tool[]> => {
    let [held] = await host.connections(ctx.env).graph.read(
      line`.entity.eid=${addressed(at)!.rest}&.${CONNECTION}&*`,
    )
    let made = held &&
      host.built[String((held[CONNECTION] as Comp).integration)]
    return made ? (await made())(ctx.env, ctx, await workingIn(ctx), held) : []
  }

  // What a connection says reaches the caller as outside words, as an MCP
  // server's reply does (connected-mcp.ts `runConnectedCommand`).
  let SOURCES: Record<Kind, {
    list: (ctx: Pooled<E>, said: string) => Promise<Command[]>
    run: (
      ctx: Pooled<E>,
      said: string,
      name: string,
      args: Record<string, unknown>,
    ) => Promise<CommandAnswer>
  }> = {
    service: {
      list: (ctx, said) => host.services.list(personal(ctx), said),
      run: (ctx, said, name, args) =>
        host.services.run(personal(ctx), said, name, args),
    },
    mcp: {
      // Whose account a call spends from stays with the Operator, which asks them.
      list: async (ctx, said) =>
        (await host.servers.list(personal(ctx), said))
          .map(({ by: _, spends: __, ...one }) => one),
      run: (ctx, said, name, args) =>
        host.servers.run(personal(ctx), said, name, args),
    },
    connection: {
      list: async (ctx, said) => {
        let mine = await owners(ctx)
        let kept = await keeping(ctx, said)
        let listed = await requests(
          host.connections(ctx.env).graph.read,
          [...mine, ...kept],
          said.length > 'connection:'.length
            ? [addressed(said)!.rest]
            : undefined,
        )
        let built = await Promise.all(
          (kept.length ? [] : listed).map(async (c) =>
            (await builtIn(ctx, c.at)).map((t): Command => ({
              at: c.at,
              name: t.name,
              title: t.title ?? t.name,
              description: t.description,
              readOnly: !!t.readOnly,
              input: t.parameters,
            }))
          ),
        )
        return [...listed, ...built.flat()]
      },
      run: async (ctx, said, name, args) => {
        let { read } = host.connections(ctx.env).graph
        let held = await owners(ctx)
        await admitted(ctx, said)
        if (name == 'request') {
          return {
            ...await request(host.connections(ctx.env), {
              at: said,
              owners: [...held, ...await keeping(ctx, said)],
              name,
              args,
            }),
            heard: true,
          }
        }
        await sendable(read, said, held)
        let tool = (await builtIn(ctx, said)).find((t) => t.name == name)
        if (!tool) throw refuse('missing', `${said} has no command ${name}`)
        let told = await tool.run(args)
        return { text: typeof told == 'string' ? told : told.text, heard: true }
      },
    },
  }

  // The sources an app's code reaches: those the person using it granted it,
  // and the connections the app uses that they may call out through (its
  // space's, or their own), read on every call, so a grant taken back, or a
  // connection the space stops the app using, stops the next one.
  let grants = async (ctx: Pooled<E>, a: NonNullable<Pooled<E>['app']>) => {
    let [granted, used] = await Promise.all([
      ctx.person == null ? [] : grantsOf(host.connections(ctx.env).graph.read, {
        app: a.app.eid,
        person: ctx.person,
      }),
      usable(host.connections(ctx.env), callerOf(ctx, a)),
    ])
    let lent = await requests(
      host.connections(ctx.env).graph.read,
      used.map((r) => String((r.connection[CONNECTION] as Comp).owner)),
      used.map((r) => r.connection.entity.eid),
    )
    return [...new Set([...granted, ...lent.map((c) => c.at)])]
  }

  let sourceAt = (ctx: Pooled<E>, said: string) => {
    let source = addressed(said)
    if (source && source.kind != 'connection') personal(ctx)
    return source
  }

  // List one source, every source of a kind (`mcp:`), or all of them. In an app,
  // this lists the person's grants and the connections the caller may use.
  let outside = async (ctx: Pooled<E>, said: string): Promise<Command[]> => {
    let kind = sourceAt(ctx, said)?.kind
    let one = kind && said.length > kind.length + 1
    let asked = ctx.app
      ? (await grants(ctx, ctx.app)).filter((at) =>
        !said || (one ? at == said : at.startsWith(said))
      )
      : (kind ? [kind] : Object.keys(SOURCES) as Kind[]).map((k) =>
        one ? said : `${k}:`
      )
    let lists = await Promise.all(asked.map((at) => {
      let { kind, rest } = addressed(at)!
      return SOURCES[kind].list(ctx, rest ? at : '')
    }))
    return lists.flat()
  }

  /** The command pool as the host lends it to this caller. */
  let commandReach = (ctx: Pooled<E>): CommandReach<Reached> => ({
    host: ctx.env,
    externalOnly: !!ctx.app,
    apps: () => host.reach.reachable(personal(ctx)),
    seated: (apps) => host.reach.offerings(personal(ctx), apps),
    customers: (at, seated) => host.reach.serving(personal(ctx), at, seated),
    outside: (at) => outside(ctx, at),
    source: (at) => {
      let source = sourceAt(ctx, at)
      if (!source) return undefined
      return async (name, args) => {
        if (ctx.app && !(await grants(ctx, ctx.app)).includes(at)) {
          throw refuse(
            'access',
            refusalWords(
              `${at} is not granted to this app: send the person using it to ./api/allow?at=${
                encodeURIComponent(at)
              }, where they allow it, or connect it to this app in its space (`,
              commandRef('connection_attach'),
              `)`,
            ),
          )
        }
        return SOURCES[source.kind].run(ctx, at, name, args)
      }
    },
    ahead: (space, who) => {
      let actor = personal(ctx)
      if (!actor.operatorScope?.administrative) actor.ahead?.(space, who)
    },
    invoke: (one, name, args) => host.invoke(ctx.env, one, name, args),
  })

  return commandReach
}
