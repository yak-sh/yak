// The commands an app declares (T-32685, T-34541): the tool entries of the
// `vocab.json` a deploy handed its store (@yaks/tools/declared) and the two tools each word it holds is
// worth (@yaks/platform/app-commands), read back here and run through the platform's `command`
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
// (@yaks/platform/customers), with the commands each opens to them, and any app
// they name as <space>/<app>, which opens the same ones at its own address.
// Using a page is enough to be a customer, so an app of somebody else's is
// unasked listed by its address and command names alone, and its own words are
// read and its commands run only where the call names it.
import { appRoleStanding, appStore, type Directory } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { type Host, spaceHost } from '@yaks/platform/host'
import { CallError } from '@yaks/tools/errors'
import { closestApps, platformSpace } from '@yaks/platform/names'
import { customerCaller, offeredTo } from '@yaks/platform/customers'
import { part } from '@yaks/effects/progress'
import { based } from '@yaks/platform/woven'
import { acting } from './apps.ts'
import { commandAt, toolsOf } from './app-command.ts'
import { declarationsFor } from './declaration.ts'
export { toolsOf } from './app-command.ts'
import {
  mayCall,
  schemaOf,
  type ToolDef,
  type Tools,
} from '@yaks/tools/declared'
import { legacyOptions } from '@yaks/vocab/tools'
import type { Ctx, Out } from './tools.ts'
import { uiMeta, VIEW_MIME } from '@yaks/tools/app-view'
import { asCaller } from '@yaks/platform/caller'
import type { Who } from './session.ts'
import { refuse } from '@yaks/tools/arguments'
import { mode, reads } from '@yaks/member'
import type { Reach } from './reach.ts'
import { r2Objects } from './lib/objects.ts'
import { prefixOf } from './files.ts'
import { told } from './stream.ts'
import {
  listConnectedCommands,
  reaches,
  runConnectedCommand,
} from './connected-mcp.ts'
import { listServiceCommands, runServiceCommand } from './service-call.ts'
import { line } from '@yaks/query'
import { bodyOf } from '@yaks/blob'
import type { Bundle, Comp } from '@yaks/graph'
import { signed } from '@yaks/graph/provenance'
import type { Tool } from '@yaks/session'
import {
  addressed,
  call,
  CONNECTION,
  grantsOf,
  type Kind,
  request,
  requests,
  sendable,
} from '@yaks/connections'
import { ctxOf } from './connections.ts'
import { admit, type Caller, Refused, usable } from '@yaks/egress'
import { egressOf } from './outbound.ts'
import { caught } from '@yaks/workerd/defects'

/** One app, as a command names it: `recipes`, or `yourname/recipes` where two
 * spaces spell one slug. */
export let at = (space: Space, app: App) => `${space.slug}/${app.slug}`

// What one app declares, as its store last accepted it: read once per request
// until the store is written to (hops.ts `recall`), since the listing, the
// roster and a call each ask it.
// Every app this caller can reach, with the space it is in — the walk both
// the listing and a call resolve through. Two apps in two spaces can share a
// slug, and then one name means two things: the first is the one that
// answers, and a call for the other says which spaces have it.
//
// The directory answers membership, spaces and apps together.
//
// Each row carries the caller's seat role in its space, so whoever lists or
// runs a command already knows who is asking without reading the seat again.
export let reachable = (ctx: Pick<Ctx, 'dir' | 'person'>) =>
  ctx.dir.reachable(ctx.person)

type Reached = Awaited<ReturnType<typeof reachable>>[number]

// Every store the caller reaches: every app in every space they belong to,
// since an entity spans apps and only the whole set can compose it (T-32698).
// Graph reach comes from space seats and app grants, filtered by the app's
// access. The directory reads it in one snapshot however many apps it holds.
//
// And the trash is out of reach, whichever row wears the word (erase.ts,
// T-34430, T-34431). This is the same answer `reachable` gives the roster, and
// the two have to agree: a deleted app that still turned up in the passage
// `about` and `initialize` put at the top of an agent's context would be an
// app the agent goes on filing things in after the person threw it away.
// Naming one is the way back to it — `app_restore` and `space_restore`, and
// any tool that names the app explicitly, resolve it by name (`inApp`).
//
// An Operator knows the space it works in, which a bare call does not (see
// the top of this file), so someone with no seat there also reaches that
// space's apps anyone may read, as a visitor to their pages does (`visiting`).
export let inReach = async (ctx: Ctx): Promise<Reach[]> => {
  let reachable = await ctx.dir.reachable(ctx.person, true)
  let held = ctx.contentApp
    ? reachable.filter(({ app }) => app.eid == ctx.contentApp)
    : reachable
  let mine =
    (await Promise.all(held.map(async ({ space, app, role, roles, guest }) => {
      let standing = roles
        ? await appRoleStanding(ctx.env, space, app, guest ? null : role, roles)
        : { role }
      let who = { ...asCaller(ctx, standing.role), ...standing }
      if (guest) who.guest = true
      return { space, app, who }
    }))).filter(({ app, who }) => reads(mode(app.access), who.role))
  return ctx.contentApp ? mine : [...mine, ...await visiting(ctx, held)]
}

// The public and open apps of the space an Operator works in, for whoever
// holds no seat there, with no role: the store answers them as it answers a
// stranger at the app's page. A seat already reaches every app of its space.
let visiting = async (ctx: Ctx, held: Reached[]): Promise<Reach[]> => {
  let eid = ctx.operatorScope?.space
  if (!eid || held.some((r) => r.space.eid == eid && !r.guest)) return []
  let space = await ctx.dir.at(eid)
  if (!space || space.trashed || platformSpace(space)) return []
  let had = new Set(held.map((r) => r.app.eid))
  return (await ctx.dir.live([space]))
    .filter((app) => !had.has(app.eid) && reads(mode(app.access), null))
    .map((app) => ({ space, app, who: asCaller(ctx, null) }))
}

// The apps a call means: all the caller can reach, or the one it named —
// `recipes`, or `yourname/recipes` where two spaces spell one slug.
export let picked = <R extends { space: Space; app: App }>(
  all: R[],
  said: string,
) => {
  if (!said) return all
  let [one, two] = said.split('/')
  return all.filter((r) =>
    two ? r.space.slug == one && r.app.slug == two : r.app.slug == one
  )
}

/** One app as a caller's commands reach it: who they are in it and what it
 * declares for them. A `customer` holds no seat or grant there, and is offered
 * only what the app opens to them. */
type Offering = {
  space: Space
  app: App
  who: Who
  tools: Tools
  guest?: boolean
  customer?: boolean
}

let offerings = async (ctx: Ctx, mine: Reached[]): Promise<Offering[]> => {
  // Every app's declaration at once: one round trip for the reach, not one
  // per app (T-34986).
  await declarationsFor(ctx.env, mine, ctx.person || undefined)
  return await Promise.all(
    mine.map(async ({ space, app, role, guest }) => ({
      space,
      app,
      guest,
      who: asCaller(ctx, role),
      tools: await toolsOf(ctx.env, space, app),
    })),
  )
}

// The app at `said`, a <space>/<app> address, whoever holds a seat there.
let addressedApp = async (ctx: Ctx, said: string) => {
  let [slug, name, more] = said.split('/')
  if (!slug || !name || more != null) return []
  let space = await ctx.dir.space(slug)
  if (!space || space.trashed || platformSpace(space)) return []
  let app = await ctx.dir.app(space, name)
  return app && !app.trashed ? [{ space, app }] : []
}

// The apps a call means where the caller holds no seat: those they use as a
// customer, or the one they addressed. Only an app that offers them something
// is here, so any other is answered as one that is missing. An Operator works
// for its own space and reaches none of these.
let serving = async (
  ctx: Ctx,
  said: string,
  seated: Offering[] = [],
): Promise<Offering[]> => {
  if (ctx.operatorScope || ctx.contentApp) return []
  let kept = await part(
    () => ctx.dir.customers(ctx.person),
    (error) => caught(error, { request: 'list the apps a customer uses' }),
  )
  let used = picked(kept.ok ? kept.value : [], said)
  if (!used.length) used = await addressedApp(ctx, said)
  let had = new Set(seated.map((o) => o.app.eid))
  let theirs = used.filter((r) => !had.has(r.app.eid))
  await declarationsFor(ctx.env, theirs, ctx.person || undefined)
  let out = await Promise.all(theirs.map(async ({ space, app }) => {
    let as = customerCaller(ctx.person, app.access)
    return {
      space,
      app,
      customer: true,
      who: { ...asCaller(ctx, null), reads: as.reads },
      tools: offeredTo(await toolsOf(ctx.env, space, app), as),
    }
  }))
  return out.filter((o) =>
    Object.values(o.tools).some((tool) => tool.discoverable !== false)
  )
}

// What there is instead, when a caller asks for a command nobody has: every
// app they reach and what it offers, so the next call is the right one rather
// than another guess. An app declaring nothing is left out — naming it would
// only say where not to look.
let offered = (mine: Offering[]) => {
  let said: string[] = []
  for (let { space, app, who, tools } of mine) {
    let names = Object.entries(tools)
      .filter(([, tool]) =>
        tool.discoverable !== false &&
        mayCall(tool.floor, who.person, who.role)
      ).map(([name]) => name)
    if (names.length) said.push(`${at(space, app)}: ${names.join(', ')}`)
  }
  return said
}

/** A signed-out caller reaches the pool through an app. */
export type PoolCtx =
  | Ctx
  | (Omit<Ctx, 'person' | 'app'> & {
    person: null
    app: NonNullable<Ctx['app']>
  })

let personal = (ctx: PoolCtx): Ctx => {
  if (ctx.person == null) {
    throw refuse('access', 'Sign in to use what you connected')
  }
  return ctx
}

// Whose connections a caller sends through: their own where the channel
// reaches the person's sources (@yaks/platform/connected-mcp `reaches`), and a space's
// for its owner in a context naming that space. An app's code sends through
// those the app uses that its caller may call out through (`usable`): the
// connections its space allowed it and those its person granted it.
let owners = async (ctx: PoolCtx): Promise<string[]> => {
  if (ctx.app) {
    return (await usable(ctxOf(ctx.env), callerOf(ctx, ctx.app)))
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

// The app's code calling, as the egress vouches for it: the person using the
// app and what they hold on it.
let callerOf = (ctx: PoolCtx, a: NonNullable<Ctx['app']>): Caller => ({
  app: a.app.eid,
  level: a.level ?? null,
  person: ctx.person,
})

// An app's call through one of its connections, admitted and counted on the
// app's link as a call through ./api/fetch is (@yaks/egress `admit`): a link
// at its cap, or one the caller may not call out through, refuses it.
let admitted = async (ctx: PoolCtx, said: string) => {
  if (!ctx.app) return
  try {
    await admit(
      egressOf(ctx.env, ctx.app.app.eid),
      callerOf(ctx, ctx.app),
      addressed(said)!.rest,
    )
  } catch (e) {
    if (e instanceof Refused) throw refuse('access', e.message)
    throw e
  }
}

// The tools an integration built into yaks.app offers through a connection,
// beside `request`, by the integration's name: the same ones the Operator
// holds for it. Each is loaded when asked.
type Built = (
  env: Ctx['env'],
  ctx: PoolCtx,
  space: Space,
  held: Bundle,
) => Promise<Tool[]>
let google = async (): Promise<Built> =>
  (await import('./operator-google.ts')).connectionTools
// Canva's, each request sent through the connection (@yaks/canva).
let canva = async (): Promise<Built> => {
  let { tools } = await import('@yaks/canva')
  return (env, _ctx, _space, held) =>
    Promise.resolve(
      tools((req) => call(ctxOf(env), held.entity.eid, req)),
    )
}
let facebook = async (): Promise<Built> => {
  let [{ syncPosts }, { filed }, { KERNEL, metaOf }] = await Promise.all([
    import('@yaks/platform/facebook'),
    import('./uploads.ts'),
    import('@yaks/platform/meta'),
  ])
  return (env, ctx, space, held) => {
    let app = ctx.app?.app
    if (!app || ctx.person != app.eid) return Promise.resolve([])
    return Promise.resolve([{
      name: 'sync_page_posts',
      title: 'Sync Facebook Page posts',
      description: 'Mirror a Page’s published posts and media to this app.',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'string' },
          original_media: { type: 'boolean' },
          on_import: { type: 'string' },
        },
        required: ['page'],
      },
      run: async ({ page, original_media, on_import }) => {
        let graph = metaOf(appStore(env.STORE, space, app, env))
        let c = ctxOf(env)
        let [handler] = typeof on_import == 'string'
          ? await graph.query(line`.tool.name=${on_import}`, { trusted: true })
          : []
        if (on_import && !handler) {
          throw refuse('missing', `No app command ${on_import}`)
        }
        let count = await syncPosts(
          {
            account: (req) => call(c, held.entity.eid, req),
            fetch: c.fetch ?? fetch,
            read: (page) =>
              graph.query(
                line`(.facebook_post.page=${page}|.facebook_feed.page=${page})`,
                {
                  trusted: true,
                },
              ),
            keep: async (media, mime, name) => {
              let file = await filed(
                env,
                space,
                app,
                graph,
                bodyOf(media),
                mime,
                name,
              )
              if (original_media === true) {
                let existing = await graph.query(
                  line`.entity.eid=${file.bundles.map((b) => b.entity.eid)}`,
                  { trusted: true },
                )
                let held = new Set(existing.map((b) => b.entity.eid))
                file.bundles = file.bundles.map((b) =>
                  held.has(b.entity.eid)
                    ? b
                    : { ...b, facebook_asset: { public: false } }
                )
              }
              return file
            },
            apply: (rows) => graph.apply(signed(rows, { by: app.eid }), KERNEL),
            problem: (error, post) =>
              caught(error, {
                space: space.slug,
                app: app.slug,
                request: 'Facebook original media',
                post,
              }),
          },
          String(page ?? ''),
          undefined,
          {
            originalMedia: original_media === true,
            onImport: handler?.entity.eid,
          },
        )
        return `Facebook posts in the feed: ${count}`
      },
    }])
  }
}
let BUILT: Record<string, () => Promise<Built>> = {
  'google-calendar': google,
  gmail: google,
  canva,
  facebook,
}

// The space a caller works in, for a built-in tool that speaks for it: the
// app's, the one its credential names, else the person's own.
let workingIn = async (ctx: PoolCtx): Promise<Space> =>
  ctx.app?.space ??
    (ctx.who?.space ? await ctx.dir.space(ctx.who.space) : null) ??
    await ctx.dir.own(personal(ctx).person)

// The built-in tools of the connection at `at`, where its integration has any.
let builtIn = async (ctx: PoolCtx, at: string): Promise<Tool[]> => {
  let [held] = await ctxOf(ctx.env).graph.read(
    line`.entity.eid=${addressed(at)!.rest}&.${CONNECTION}&*`,
  )
  let made = held &&
    BUILT[String((held[CONNECTION] as Comp).integration)]
  return made ? (await made())(ctx.env, ctx, await workingIn(ctx), held) : []
}

// What a connection says reaches the caller as outside words, as an MCP
// server's reply does (connected-mcp.ts `runConnectedCommand`).
let SOURCES: Record<Kind, {
  list: (ctx: PoolCtx, said: string) => Promise<Command[]>
  run: (
    ctx: PoolCtx,
    said: string,
    name: string,
    args: Record<string, unknown>,
  ) => Promise<Out>
}> = {
  service: {
    list: (ctx, said) => listServiceCommands(personal(ctx), said),
    run: (ctx, said, name, args) =>
      runServiceCommand(personal(ctx), said, name, args),
  },
  mcp: {
    list: (ctx, said) => listConnectedCommands(personal(ctx), said),
    run: (ctx, said, name, args) =>
      runConnectedCommand(personal(ctx), said, name, args),
  },
  connection: {
    list: async (ctx, said) => {
      let listed = await requests(
        ctxOf(ctx.env).graph.read,
        await owners(ctx),
        said.length > 'connection:'.length
          ? [addressed(said)!.rest]
          : undefined,
      )
      let built = await Promise.all(
        listed.map(async (c) =>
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
      let { read } = ctxOf(ctx.env).graph
      let held = await owners(ctx)
      await admitted(ctx, said)
      if (name == 'request') {
        return {
          ...await request(ctxOf(ctx.env), {
            at: said,
            owners: held,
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
let grants = async (ctx: PoolCtx, a: NonNullable<Ctx['app']>) => {
  let [granted, used] = await Promise.all([
    ctx.person == null ? [] : grantsOf(ctxOf(ctx.env).graph.read, {
      app: a.app.eid,
      person: ctx.person,
    }),
    usable(ctxOf(ctx.env), callerOf(ctx, a)),
  ])
  let lent = await requests(
    ctxOf(ctx.env).graph.read,
    used.map((r) => String((r.connection[CONNECTION] as Comp).owner)),
    used.map((r) => r.connection.entity.eid),
  )
  return [...new Set([...granted, ...lent.map((c) => c.at)])]
}

let sourceAt = (ctx: PoolCtx, said: string) => {
  let source = addressed(said)
  if (source && source.kind != 'connection') personal(ctx)
  return source
}

// List one source, every source of a kind (`mcp:`), or all of them. In an app,
// this lists the person's grants and the connections the caller may use.
let outside = async (ctx: PoolCtx, said: string): Promise<Command[]> => {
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

// A hosted command declares its actual effect after `command` resolves it.
let readsOnly = (tool: ToolDef) => tool.query != null || tool.readOnly === true

/**
 * One command, run. `said` names the app where the caller named one, and is ''
 * where they left it out — which works whenever one app of theirs declares the
 * command, and says which apps do where several are.
 *
 * A name nobody has is a sentence saying what there IS, never an empty answer:
 * the command list is a person's own and a model cannot have memorized it.
 */
export let runCommand = async (
  ctx: PoolCtx,
  said: string,
  name: string,
  args: Record<string, unknown>,
): Promise<Out> => {
  let source = sourceAt(ctx, said)
  if (source) {
    if (ctx.app && !(await grants(ctx, ctx.app)).includes(said)) {
      throw refuse(
        'access',
        `${said} is not granted to this app: send the person using it to ./api/allow?at=${
          encodeURIComponent(said)
        }, where they allow it, or connect it to this app in its space (connection_attach)`,
      )
    }
    return SOURCES[source.kind].run(ctx, said, name, args)
  }
  if (ctx.app) {
    throw refuse(
      'arguments',
      'at names a source, mcp:, service: or connection:; leave it out for this app’s own commands',
    )
  }
  let actor = personal(ctx)
  let all = await reachable(actor)
  let seated = await offerings(actor, picked(all, said))
  let declaring = (of: Offering[]) =>
    of.flatMap((o) =>
      Object.hasOwn(o.tools, name) ? [{ ...o, tool: o.tools[name] }] : []
    )
  // Their own apps first; the ones they are a customer of where none of
  // theirs has the command, or the name is none of theirs.
  let found = declaring(seated)
  let theirs = !found.length && (!said || !seated.length)
    ? await serving(actor, said, seated)
    : []
  // An app they are only a customer of takes their arguments where they name it.
  if (said) found.push(...declaring(theirs))
  let mine = [...seated, ...theirs]
  if (said && !mine.length) {
    throw new CallError(
      'missing',
      'Command target not found. Call app_list() and use the app’s space and slug.',
      `no app ${said}. app_list() lists your apps.` +
        (all.length
          ? closestApps(said, all.map((r) => at(r.space, r.app)))
          : ' You have no apps yet. app_new makes one.'),
    )
  }
  if (found.length > 1) {
    throw refuse(
      'arguments',
      `${name} is a command of ${
        found.map((f) => at(f.space, f.app)).join(' and ')
      } — say which app`,
    )
  }
  if (!found.length) {
    let there = offered(mine)
    throw refuse(
      'missing',
      `no command ${name}${said ? ` in ${said}` : ''} — ${
        there.length
          ? `your apps offer ${there.join('; ')}`
          : 'no app you can reach declares one'
      }. commands lists them with their arguments.`,
    )
  }
  let { space, app, who, guest, customer, tool } = found[0]
  let lookup = readsOnly(tool)
  // Start the optional reply's tracker read beside the app's work, as the
  // other writing tools do. `answered` still rechecks the seat before using
  // it. Administrative reach can supply a role without a seat.
  if (
    !lookup && !guest && !customer && !actor.operatorScope?.administrative &&
    mayCall(tool.floor, who.person, who.role)
  ) actor.ahead?.(space, who)
  let answer = await commandAt(
    ctx.env,
    space,
    app,
    who,
    name,
    tool,
    args,
    acting(ctx.env, space, app, who),
  ).catch((e) => {
    throw e instanceof CallError && e.code == 'arguments'
      ? retried(e, name, at(space, app), tool, args)
      : e
  })
  return {
    ...answer,
    // A customer's answer is the app's words, not their own.
    ...customer ? { heard: true as const } : {},
    // The space on an answer is for the news rider, which reads and marks
    // unseen errors. A declared lookup must leave that news untouched, and a
    // customer is owed none of it.
    ...!lookup && !customer ? { space } : {},
  }
}

// An argument refusal ended with the call that works: what was sent, each
// required argument it lacks held by a placeholder, inside `args`.
let retried = (
  e: CallError,
  name: string,
  app: string,
  tool: ToolDef,
  sent: Record<string, unknown>,
) => {
  let lacked = (tool.required ?? []).filter((arg) => sent[arg] == null)
  if (!lacked.length) return e
  let args = {
    ...sent,
    ...Object.fromEntries(lacked.map((arg) => [arg, `<${arg}>`])),
  }
  let said = new CallError(
    e.code,
    e.summary,
    `${e.detail ? `${e.detail} ` : ''}Call command with ${
      JSON.stringify({ name, app, args })
    }.`,
  )
  said.ask = e.ask
  return said
}

/** One command, as `commands` says it. */
export type Command = {
  /** where it is, as `command` takes it: `yourname/recipes` */
  at: string
  name: string
  title: string
  description: string
  readOnly: boolean
  /** its arguments, as JSON Schema — what `command` fills `args` with */
  input: unknown
  /** command-line grammar, only where the app explicitly declared it */
  positional?: ToolDef['positional']
  /** Spelling kept for previously published readers. */
  options?: ReturnType<typeof legacyOptions>
  /** the page a host draws its answer in, where it named one */
  view?: string
}

/**
 * Every command the caller can reach, or the ones of the one app they named.
 *
 * A command's own name is its whole name — `add_recipe`, not
 * `recipes__add_recipe` — because the app is said beside it rather than
 * spliced into it, and nothing here has to be a host-safe MCP tool name any
 * more. Its description carries the app's title and address: a slug is not
 * what the person called it, and a model choosing between commands reads the
 * words. Two apps may spell one command; both are listed, and `command` asks
 * which when it is called with neither named.
 */
export let commandListing = async (
  ctx: PoolCtx,
  said = '',
) => {
  if (ctx.app || addressed(said)) {
    return { commands: await outside(ctx, said), uses: [] }
  }
  let actor = personal(ctx)
  let out = said ? [] : await outside(ctx, '')
  let seated = await offerings(actor, picked(await reachable(actor), said))
  let theirs = !said || !seated.length ? await serving(actor, said, seated) : []
  let named = said && seated.length == 1 ? seated[0] : undefined
  let heard = !!named?.app.installed || theirs.length > 0
  let uses = said ? [] : theirs.map(({ space, app, tools }) => ({
    at: at(space, app),
    names: Object.entries(tools)
      .filter(([, tool]) => tool.discoverable !== false)
      .map(([name]) => name),
  }))
  for (
    let { space, app, who, tools } of said ? [...seated, ...theirs] : seated
  ) {
    for (let [name, tool] of Object.entries(tools)) {
      if (
        tool.discoverable === false ||
        !mayCall(tool.floor, who.person, who.role)
      ) continue
      heard ||= !!app.installed
      let input = schemaOf(tool, { short: true })
      let options = legacyOptions({
        positional: tool.positional,
        inputSchema: input,
      })
      out.push({
        at: at(space, app),
        name,
        title: `${app.title || app.slug}: ${name}`,
        description: `${tool.description} — ${app.title || app.slug}, an app ` +
          `at ${spaceHost(ctx.env, space.slug)}/${app.slug}/`,
        // The declaration says which it is: a `query` tool is a filter line
        // and reads, an `apply` tool is a template and writes. Nothing an app
        // writes here leaves the platform, so none of them is open-world, and
        // a template carrying nulls can drop a component — so a writer takes
        // the destructive default rather than a promise this side cannot keep.
        readOnly: readsOnly(tool),
        input,
        ...(Object.keys(options).length ? { options } : {}),
        ...(tool.positional ? { positional: tool.positional } : {}),
        // The page this command's answer draws itself in, where it named one
        // (T-32687). It is still a `ui://` resource of this door's — the
        // resource list is a caller's own and no directory snapshots it — so
        // what moved is only who names it: `command` carries the uri on its
        // answer rather than a per-app tool carrying it in the tool list.
        ...(tool.view ? { view: viewUri(space, app, tool.view) } : {}),
      })
    }
  }
  return { commands: out, uses, named, heard }
}

export let listCommands = async (ctx: PoolCtx, said = ''): Promise<Command[]> =>
  (await commandListing(ctx, said)).commands

// An app whose views moved is news to everyone who can reach it: their
// resource list is stale, and MCP's word for that is `notifications/resources/
// list_changed` on the session's stream (stream.ts, T-33004). Reaching the app
// is being in the space, so the space's members are who to tell — each on
// their own object, which holds the line whether or not they are listening
// this second. One directory read per event, and nothing at all otherwise.
//
// The tool list is not news any more (T-34541), because it does not move: an
// app's own verbs are commands inside `command` and every caller sees the same
// roster, so a deploy that grew a verb, a person added to a space and an app
// into the trash all leave the tool list exactly where it was. A release still
// says all three lists moved (stream.ts `crossed`), which is the one thing
// that can move them.
//
// The two it needs and nothing else, so a door with no caller behind it can
// say the same news: the space page's restore form is a person's browser, not
// a tool call (apps.ts `saved`).
export let viewsMoved = async (
  ctx: { env: Env; dir: Directory },
  space: Space,
) => {
  for (let person of await ctx.dir.members(space)) {
    await told(ctx.env, person, 'notifications/resources/list_changed')
  }
}

// One person's reach moved without any deploy (T-33004): added to or removed
// from a space, every view its apps declare appeared or went for them, and
// `viewsMoved` above walks members — which they only just are, or no longer
// are. Told directly.
export let reachChanged = async (env: Env, person: string) => {
  await told(env, person, 'notifications/resources/list_changed')
}

// A view a tool declares (T-32687): a page in the app's own files, offered
// at this door as a `ui://` resource the host renders the answer in. The
// address is the app's own, with the scheme swapped — `ui://<space>/<app>/
// <file>` — so a host that read the resource and a host that read the tool
// name the same thing without either knowing the other.
export let viewUri = (space: Space, app: App, file: string) =>
  `ui://${space.slug}/${app.slug}/${file}`

let AT = /^ui:\/\/([a-z0-9-]+)\/([a-z0-9-]+)\/(.+)$/

// Where the app's own pages live, which is what a relative URL inside a view
// has to mean.
let siteOf = (space: Space, env: Host = {}) =>
  `https://${spaceHost(env, space.slug)}`

// The host renders a view with no same-origin server behind it (spec
// §Content Requirements: an HTML document handed over as a resource), so a
// page lifted out of an app's files would lose every relative URL it has.
// The door prepends a `<base href>` naming the app's address and declares
// that address in the resource's `_meta.ui.csp` — `baseUriDomains` for the
// tag to be honored at all, `resourceDomains` for the stylesheet and the
// image it then reaches for. What a view still cannot do this way is
// `./api/…`: that is a cross-site request carrying no session cookie. Its
// data arrives in the tool's answer, and a redraw is a `tools/call` back
// through the host, which does carry who is asking — so nothing here is a
// `connectDomains`.
//
// The same site is the view's sandbox `domain` (tools.ts `uiMeta`): one
// origin per space, so one person's app view never shares a sandbox with
// another's.
export let metaFor = (space: Space, env: Host = {}) =>
  uiMeta(siteOf(space, env), {
    baseUriDomains: [siteOf(space, env)],
    resourceDomains: [siteOf(space, env)],
  })

// The pages the caller can reach, one entry each however many tools draw in
// them. What is listed is what a tool named: an app's other files are the
// web's business, not this door's, and a private app's are nobody's.
export let listViews = async (ctx: Ctx) => {
  let out: {
    uri: string
    name: string
    title: string
    description: string
    mimeType: string
    _meta: ReturnType<typeof metaFor>
  }[] = []
  let seen = new Set<string>()
  for (
    let { space, app, tools } of await offerings(ctx, await reachable(ctx))
  ) {
    for (let tool of Object.values(tools)) {
      if (!tool.view) continue
      let uri = viewUri(space, app, tool.view)
      if (seen.has(uri)) continue
      seen.add(uri)
      out.push({
        uri,
        name: `${space.slug}/${app.slug}/${tool.view}`,
        title: `${app.title || app.slug}: ${tool.view}`,
        description: `A page ${app.title || app.slug} draws its own tools' ` +
          `answers in, from ${spaceHost(ctx.env, space.slug)}/${app.slug}/.`,
        mimeType: VIEW_MIME,
        _meta: metaFor(space, ctx.env),
      })
    }
  }
  return out
}

// One view's bytes, or null when no app the caller can reach declares that
// page. A file is readable here only because a tool named it: this is not a
// door onto an app's files, and a private app's pages stay private.
export let readView = async (ctx: Ctx, uri: string) => {
  let at = AT.exec(uri)
  if (!at) return null
  let [, slug, name, file] = at
  let seated = await offerings(
    ctx,
    picked(await reachable(ctx), `${slug}/${name}`),
  )
  let [mine] = seated.length ? seated : await serving(ctx, `${slug}/${name}`)
  if (!mine) return null
  let { space, app, tools } = mine
  let declared = Object.values(tools).some((t) => t.view == file)
  if (!declared) return null
  let blobs = r2Objects(ctx.env.BLOBS)
  let key = `${prefixOf(space, app)}/${file}`
  if (!(await blobs.has(key))) return null
  let page = new TextDecoder().decode(await blobs.get(key))
  // The same tag the app door gives every page it serves (apps.ts
  // `based`), at the absolute address a page rendered off-origin needs.
  let home = `${siteOf(space, ctx.env)}/${app.slug}/`
  return { uri, text: based(home, page), _meta: metaFor(space, ctx.env) }
}
