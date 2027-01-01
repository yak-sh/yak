// What a connector serves a signed-in person beside its tools: the guide, the
// pages and prompts, the arguments older callers send, the reads begun before a
// call is admitted, and what a result carries back. A host lends the words, the
// person's stores and the log their results are kept in.
import {
  type Exchange,
  type Invocation,
  type Notice,
  type Rpc,
  type Server,
} from '@yaks/mcp'
import { argsOf, type Bundle } from '@yaks/graph'
import type { Heard, Said } from '@yaks/mcp/stream'
import type { Clock } from '@yaks/workerd/timing'
import type { Refusal } from '@yaks/tools'
import { needsReach, scopeFor } from './connector-request.ts'
import { digest } from '@yaks/graph/sha256'
import { type Attempt, refusalSignature, STOP_RETRY } from './refusal-loop.ts'
import { translated } from '@yaks/mcp/tools'
import { activityAgent, binding, conversationIn } from './connected-activity.ts'
import { appAdminStanding } from './app-standing.ts'
import { writes } from '@yaks/member'
import { VIEW_MIME } from '@yaks/tools/app-view'
import { background, caught } from '@yaks/workerd/defects'
import { refuse } from '@yaks/tools/arguments'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { appUrl, type Host } from '@yaks/platform/host'
import type { Listing } from '@yaks/platform/routes'
import { keeping, type Outside } from './person-said.ts'
import type { Doc } from './preauth.ts'
import type { Asked } from './wire.ts'

/** One caller, as the connector reads them. */
export type Served = {
  env: Host & { SESSION_SECRET?: string; WIRE?: unknown }
  dir: Pick<Directory, 'holding' | 'role'>
  person: string
  who?: {
    via?: string | null
    grant?: string | null
    connection?: string | null
    agent?: string | null
    instrument?: string | null
  }
  mcpSession?: string
  /** the conversation outside yaks.app this call came from, where the host has
   * named it */
  talk?: Outside
}

/** An app in reach, as a listing names it. */
export type Named = { space: Space; app: App }

/** What the apps in reach say about themselves, read when asked. */
export type Stood<E> = {
  apps: () => Promise<E[]>
  listed: () => Promise<Named[]>
}

/** A prompt a person picks by name. */
export type Prompt = {
  name: string
  title: string
  description: string
  arguments: { name: string; description: string; required?: boolean }[]
  say: (
    args: Record<string, string>,
    made: { title: string; url: string }[] | null,
    env?: Host,
    more?: Record<string, string>,
  ) => string
}

/** A page an app declares, as a resource. */
export type View = {
  uri: string
  name: string
  title: string
  description: string
  mimeType: string
  _meta: Record<string, unknown>
}

/** A space the person writes in, with their seat there. */
export type At = { space: Space; role: Who['role'] }

type Keeping = Parameters<typeof keeping<At>>[0]

/** What a host lends. */
export type ServingHost<C extends Served, E> = {
  docs: (env: C['env']) => Doc[]
  guideText: (env: C['env'], uri: string) => Promise<string>
  listViews: (ctx: C) => Promise<View[]>
  readView: (
    ctx: C,
    uri: string,
  ) => Promise<
    { uri: string; text: string; _meta?: Record<string, unknown> } | null
  >
  PROMPTS: Prompt[]
  /** the prompt that works on one app of the person's */
  WORK: Prompt
  names: (apps: E[]) => string[]
  picked: (apps: E[], name: string) => E[]
  section: (app: E, env: C['env']) => string
  /** a read's `space` and `app` as a filter on it */
  inApp: (
    name: string,
    args: Record<string, unknown>,
  ) => Record<string, unknown>
  /** split an app named `<space>/<app>`, in place */
  apart: (args: Record<string, unknown>) => void
  seatIn: (ctx: C, slug: string) => Promise<{ space: Space }[]>
  defaultSpace: (ctx: C) => Promise<Space | undefined>
  /** keep what the person said in the space's Operator store */
  keep: (
    ctx: C,
    ...said: [...Parameters<Keeping['keep']>, told?: true]
  ) => ReturnType<Keeping['keep']>
  /** the way to the person's own machine through the space's tunnel */
  machine: (ctx: C, space: Space) => ReturnType<Keeping['machine']>
  /** whether a call was refused the same way again */
  repeatedRefusal: (
    env: C['env'],
    person: string,
    attempt: Attempt,
  ) => Promise<boolean>
  /** what the person's log has for a result */
  rostered: (env: C['env'], person: string, asked: Asked) => Promise<Heard>
  /** what a result carried, for the log to forget */
  said: (env: C['env'], person: string, said: Said) => Promise<void>
}

/** What an address's listing says of what is served beside the tools. */
type Limits = Pick<Listing, 'viewless'>

/** What a connector serves over those. */
export type Serving<C extends Served, E> = {
  /** a call with its arguments under the names its tool takes now */
  current: (rpc: Rpc, scoped: boolean) => Rpc
  extend: (
    ctx: C,
    stood: Stood<E>,
    limits?: Limits,
  ) => (server: Server, exchange?: Exchange) => Promise<void>
  /** begin the directory reads a call will need */
  ahead: (
    dir: Pick<Directory, 'page' | 'reachable' | 'listing' | 'holding'>,
    person: string,
    rpc: Rpc,
  ) => Promise<void>
  hears: (
    ctx: C,
    rpc: Rpc,
  ) => (words: string, invocation: Invocation) => Promise<unknown>
  retryAdvice: (
    ctx: C,
  ) => (
    call: Bundle,
    tool: string,
    refusal?: Refusal,
  ) => Promise<string | undefined>
  told: (
    ctx: C,
    words: string,
    args: Record<string, unknown>,
    space?: Space,
  ) => Promise<void>
  noticed: (
    ctx: C,
    asked: Asked,
    c: Clock,
    invocation: Invocation,
  ) => Promise<Notice | undefined>
}

// Everything this connector serves that is not a tool, registered on the same
// server the package built (@yaks/mcp `extend`).
//
// The resources are the guide and its deep pages, which anybody may read, and
// the pages an app declares (./app-views.ts), which only someone who can
// reach that app is told about, and only at an address whose listing isn't
// `viewless`. The platform contributes none of its own. The prompts are the
// ones a person picks by name (prompts.ts, T-32981).
//
// What is read for them is read only for an exchange that reads it (@yaks/mcp
// `Exchange`): an app's pages for a `resources/` request, its notes for a
// `prompts/` one. A server is built for every call, and a `tools/call` lists
// neither, so it reads no app for them (T-35479). A server serving a whole
// connection has no one exchange, and is given everything.
let reads = (exchange: Exchange | undefined, kind: string) =>
  !exchange || exchange.method.startsWith(`${kind}/`)

// An old caller is answered, never corrected (C-32607 item 2). A connector
// configured against the generic tier's former argument names is somebody's,
// already installed; @yaks/mcp `translated` renames them at every door, and
// here first, so what follows reads the current names.
//
// On a query the app and space become an `.in=` filter here so the door
// reads only that app's reach. On a write they stay on the call until it
// has produced its bundles (@yaks/operator/operator-graph-tools `targeted`).
// Signed out the pair is the call's scope,
// read off the arguments before any graph exists (anon.ts `opened`), so
// `scoped` tells us whether this caller has a reach for an app to be narrowed
// out of.
let SCOPED = new Set(['graph_apply', 'graph_query', 'search'])

/** Serve a connector over what a host lends. */
export let servingOf = <C extends Served, E>(
  host: ServingHost<C, E>,
): Serving<C, E> => {
  let {
    docs,
    guideText,
    listViews,
    readView,
    PROMPTS,
    WORK,
    names,
    picked,
    section,
    inApp,
    apart,
    seatIn,
    defaultSpace,
    repeatedRefusal,
    rostered,
    said,
  } = host

  let heard = (
    name: string,
    args: Record<string, unknown>,
    scoped: boolean,
  ) => {
    if (!SCOPED.has(name)) return args
    let out = translated(name, args)
    // Signed out, the pair stays exactly where the caller put it: it is the
    // call's own scope there, declared on the tool (anon.ts scope) and read
    // here, not a narrowing of a reach nobody has.
    if (!scoped) return out
    if (name != 'search') return inApp(name, out)
    let { app: _, space: __, ...rest } = out
    return rest
  }

  // A call with its arguments under the names its tool takes now (`heard`).
  let current = (rpc: Rpc, scoped: boolean): Rpc =>
    rpc.method != 'tools/call' ? rpc : {
      ...rpc,
      params: {
        ...rpc.params,
        arguments: heard(
          String(rpc.params?.name),
          (rpc.params?.arguments ?? {}) as Record<string, unknown>,
          scoped,
        ),
      },
    }

  let extend = (ctx: C, stood: Stood<E>, limits: Limits = {}) =>
  async (
    server: Server,
    exchange?: Exchange,
  ) => {
    for (let doc of docs(ctx.env)) {
      server.resource(doc.name, doc.uri, {
        title: doc.title,
        description: doc.description,
        mimeType: doc.mimeType,
      }, async () => ({
        contents: [{
          uri: doc.uri,
          mimeType: doc.mimeType,
          text: await guideText(ctx.env, doc.uri),
        }],
      }))
    }
    let viewed = !limits.viewless && reads(exchange, 'resources')
    for (let view of viewed ? await listViews(ctx) : []) {
      server.resource(view.name, view.uri, {
        title: view.title,
        description: view.description,
        mimeType: view.mimeType,
        _meta: view._meta,
      }, async () => {
        let page = await readView(ctx, view.uri)
        if (!page) throw refuse('missing', `no resource ${view.uri}`)
        return { contents: [{ ...page, mimeType: VIEW_MIME }] }
      })
    }
    // What this person has already made, for the prompt that is about that
    // (prompts.ts `app-ideas`): the apps in reach by name and address, taken
    // from what the door gathers rather than read a second time, and only when
    // a prompt is asked for.
    let made = async () =>
      (await stood.listed()).map((e) => ({
        title: e.app.title || e.app.slug,
        url: appUrl(e.space, e.app, ctx.env),
      }))
    for (let p of PROMPTS) {
      server.prompt(p.name, {
        title: p.title,
        description: p.description,
        arguments: p.arguments.map((a) => ({
          name: a.name,
          description: a.description,
          required: !!a.required,
        })),
      }, async (args) => ({
        description: p.description,
        messages: [{
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: p.say(
              Object.fromEntries(
                Object.entries(args ?? {})
                  .filter(([name]) => p.arguments.some((a) => a.name == name))
                  .map(([k, v]) => [k, String(v ?? '')]),
              ),
              await made(),
              ctx.env,
            ),
          },
        }],
      }))
    }
    // And the one that works on an app of theirs (prompts.ts `WORK`): listed
    // the same for everyone, the person's apps offered as its argument is
    // typed, and the app picked read back with its notes.
    server.prompt(WORK.name, {
      title: WORK.title,
      description: WORK.description,
      arguments: WORK.arguments.map((a) => ({ ...a, required: !!a.required })),
    }, async (args) => {
      let apps = await stood.apps()
      let app = String(args.app ?? '')
      let found = picked(apps, app)
      if (!found.length) {
        throw refuse(
          'missing',
          apps.length
            ? `No app of yours is called ${app}. Your apps: ${
              names(apps).join(', ')
            }.`
            : `No app of yours is called ${app}: you have no apps yet.`,
        )
      }
      return {
        description: WORK.description,
        messages: [{
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: WORK.say({ app }, null, ctx.env, {
              about: found.map((e) => section(e, ctx.env)).join('\n\n'),
            }),
          },
        }],
      }
    }, async (argument) => argument == 'app' ? names(await stood.apps()) : [])
    // Declaring `logging` invites `logging/setLevel`, so it is answered rather
    // than refused. There is nothing to set: the one thing this connector ever
    // logs is a break, at `error`, and nothing quieter is ever sent (unseen.ts
    // `noted`).
    server.capable({ logging: {} })
    server.handle('logging/setLevel', () => ({}))
  }

  // These are reads only. Authentication still finishes before any tool runs.
  let ahead = async (
    dir: Pick<Directory, 'page' | 'reachable' | 'listing' | 'holding'>,
    person: string,
    rpc: Rpc,
  ) => {
    let name = String(rpc.params?.name ?? '')
    let args = rpc.params?.arguments
    let input = args && typeof args == 'object' && !Array.isArray(args)
      ? heard(name, args as Record<string, unknown>, true)
      : {}
    let call = { ...rpc, params: { ...rpc.params, arguments: input } }
    let scope = scopeFor(call)
    let [space, app] = scope?.split('/') ?? []
    if (scope) {
      await (app
        ? dir.page(space, app, person, true, true)
        : dir.reachable(person, true))
    } else if (needsReach(call)) {
      await dir.reachable(person, true)
    } else if (name == 'app_list') {
      await dir.listing(person)
    } else if (typeof input.app == 'string') {
      let target = { ...input }
      apart(target)
      let app = String(target.app)
      let over = appAdminStanding(name, target)
      let every = name != 'app_files' || !over
      await (typeof target.space == 'string'
        ? dir.page(target.space, app, person, over, every)
        : dir.holding(app, person, over, every))
    }
  }

  // The space a call acts in where it names one, by space or by an app only one
  // of the person's spaces holds, else their own, with their seat there: where
  // the words it passes on are kept, in a space they write in.
  let actsIn = async (ctx: C, args: Record<string, unknown>) => {
    let target = { ...args }
    let named: Space | undefined
    try {
      apart(target)
      if (typeof target.space == 'string' && target.space) {
        named = (await seatIn(ctx, target.space))[0]?.space
      } else if (typeof target.app == 'string' && target.app) {
        let held = (await ctx.dir.holding(target.app, ctx.person))?.holding
        if (held?.length == 1) named = held[0]
      }
    } catch {
      // A space or app the call names wrongly is its tool's to refuse.
    }
    for (let space of [named, await defaultSpace(ctx)]) {
      if (!space) continue
      let role = await ctx.dir.role(space, ctx.person) as Who['role']
      if (writes(role)) return { space, role }
    }
  }

  // What the person said to the assistant making a call, passed on as a task's
  // `request`, or as `person_said` by a client with an older tool list
  // (@yaks/mcp `Options.personSaid`): kept as their words in the
  // Operator store of the space the call acts in, and on their machine through
  // that space's tunnel where they own one (@yaks/connector/person-said). It
  // runs behind the call, which never waits on it.
  let hears = (ctx: C, rpc: Rpc) => {
    let who = ctx.who
    let meta = rpc.params?._meta as Record<string, unknown> | undefined
    // The conversation the host named for the call, so words a task already
    // keeps there are not kept again under another; else as Connected activity
    // groups its calls.
    let { agent, conversation } = ctx.talk ?? {
      agent: activityAgent(who?.agent ?? ''),
      conversation: binding(
        ctx.person,
        who?.connection ?? who?.grant ?? who?.agent ?? who?.via ?? '',
        conversationIn(meta),
        ctx.mcpSession,
      ).group,
    }
    let heard = keeping<At>({
      person: ctx.person,
      agent,
      conversation,
      space: (args) => actsIn(ctx, args),
      keep: (at, said) => host.keep(ctx, at, said),
      // The yak CLI runs on the machine itself, whose own transcripts already
      // hold what its person said there.
      machine: async ({ space }) => {
        if (who?.agent?.toLowerCase() == 'yak') return null
        return await host.machine(ctx, space)
      },
      report: (error) =>
        caught(error, { request: 'POST /mcp person_said', agent }),
    })
    return (words: string, invocation: Invocation) => {
      let work = heard(words, argsOf(invocation.call), invocation.started)
      background(work)
      return work
    }
  }

  let retryAdvice =
    (ctx: C) => async (call: Bundle, tool: string, refusal?: Refusal) => {
      let { env, person, who } = ctx
      let instrument = who?.instrument
      if (!env.WIRE || !env.SESSION_SECRET || !instrument) return
      let lane = await digest(JSON.stringify([instrument, tool]))
      if (!refusal) {
        background(
          repeatedRefusal(env, person, { lane }).then(
            () => {},
            (error) => caught(error, { request: 'mcp refusal tracking', tool }),
          ),
        )
        return
      }
      let signature = await digest(JSON.stringify([
        env.SESSION_SECRET,
        refusalSignature(argsOf(call), refusal.code, refusal.said),
      ]))
      return await repeatedRefusal(env, person, { lane, signature })
        ? STOP_RETRY
        : undefined
    }

  // Record only words carried to a named conversation, as the Operator's
  // words, through the same kernel-only write as the person's words.
  let told: Serving<C, E>['told'] = async (ctx, words, args, space) => {
    if (!ctx.talk || !ctx.who?.agent || !ctx.person || !words.trim()) return
    let role = space &&
      await ctx.dir.role(space, ctx.person) as Who['role'] | undefined
    let at = space
      ? role && writes(role) ? { space, role } : undefined
      : await actsIn(ctx, args)
    if (at) {
      await host.keep(ctx, at, { person: ctx.person, ...ctx.talk, words }, true)
    }
  }

  // What the person's Wire has for this result, asked beside the tool.
  // The Wire forgets a notice only when a result carries it.
  let noticed = (
    ctx: C,
    asked: Asked,
    c: Clock,
    invocation: Invocation,
  ): Promise<Notice | undefined> => {
    let heard = c.time('roster', () => rostered(ctx.env, ctx.person, asked))
    let { activity: _, ...held } = asked
    background(heard.then(() => {}, () => {}))
    return heard.then(({ line, notices, replies }) =>
      line
        ? {
          line,
          said: () =>
            background(
              (async () => {
                await told(ctx, line, argsOf(invocation.call))
                await said(ctx.env, ctx.person, { ...held, notices, replies })
              })().catch((
                e,
              ) => caught(e, { request: 'POST /mcp roster said' })),
            ),
        }
        : undefined
    )
  }

  return { current, extend, ahead, hears, retryAdvice, noticed, told }
}
