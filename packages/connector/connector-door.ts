// The connector (D-32318 §The agent door): `POST /mcp` at the apex, an MCP
// server over Streamable HTTP — one JSON-RPC request in, one JSON reply out,
// no session held — so a restart strands nobody and a Worker isolate holds
// nothing between calls except a stream a client is holding open: `GET /mcp`
// is that stream (@yaks/mcp/stream), and what is sent down it is
// `notifications/resources/list_changed` when the pages an app's commands draw
// in move (T-33004), the three lists when it resumes on another release, and
// the tool list when a call finds it is not the one the client cached. A client
// of revision 2026-07-28 holds `subscriptions/listen` instead, and hears the
// same down that (./connector-news.ts).
//
// The protocol is the package's (T-33812). @yaks/mcp implements all of it —
// initialize, ping, tools, resources, prompts — over the graph and the
// `Authenticate` it is given, exactly as the Store's own MCP endpoint does
// (graph.ts `door`). Two tiers of tools are listed on that one server:
//
//   the generic tier   graph_apply, graph_query, graph_show, graph_schema and
//                      search over the caller's whole reach, bundles in and
//                      out, with the schemas derived from the loaded
//                      vocabulary
//   the platform tier  space_new, the app_* family, domain_*, member_*,
//                      commands, command, feedback and about, contributed as a
//                      plugin's tools (the host's `connected`) rather than read
//                      from a table here
//
// The tool list is fixed (T-34541): the same names, in the same order, for
// every caller — anonymous, signed in, one app or thirty. What an app of the
// person's own declares is not a tool but a command (./command-pool.ts), listed by
// `commands` and run by `command`, because a directory snapshots this list
// when a connector is submitted and serves that snapshot forever: a per-caller
// name in it is a name the published connector can never match. Nothing is
// dropped for want of a token either — a tool a stranger may not call is
// listed as requiring `oauth2` and refuses the call (./anon.ts `barred`).
//
// What this file still owns is everything that is NOT the protocol: the
// resources and prompts it registers on the same server through `extend`, the
// stream, and who is asking. `initialize` returns an `Mcp-Session-Id` so a
// client can name its stream and resume it after a drop. New ids also seal
// the session's writer instrument for the authenticated person; every POST
// still authenticates independently and stays stateless.
//
// Every tool reply for a space ends with what is unseen there (unseen.ts):
// each open exception or error not yet reported, one line, then marked, so no
// break in an app goes unseen by the agent that builds it (T-32362). That is
// added by the tool now (./connector-calls.ts), not here.
//
// Who is asking is @yaks/identity/asking's `asking`: the platform session cookie a
// browser carries, or the OAuth bearer an agent carries, one answer either
// way — and beside it whether a credential was offered at all, because the two
// refusals differ. It is deliberately not the vouched `x-yak-person` header —
// the platform sets that header on the request it hands an app, and this code
// is at the apex reading a request straight off the internet, where the header
// is only ever a client's claim about itself. A 401 carries identity's
// `WWW-Authenticate` challenge, which is what an MCP client follows into the
// OAuth flow, and a caller that named a JSON-RPC id gets that same challenge
// in the refusal's own `_meta['mcp/www_authenticate']` too (@yaks/mcp `door`) —
// one endpoint, sending the challenge the two ways the two directories read
// it.
//
// Every request needs sign-in by default, including discovery. `?auth=mixed`
// offers the pre-auth surface (T-33030): static orientation and guide pages,
// plus the tools anon.ts permits over a graph with nobody in it. Its full
// roster keeps each tool's securitySchemes, so clients can offer sign-in at
// the first protected call. `?auth=required` remains the default's alias for
// existing connectors. These three share one resource and OAuth flow.
//
// `/mcp/claude` is the address Claude's directory lists, the same door with
// its own resource metadata. It omits generic executors and starts no image,
// video or audio models (./listings.ts). `/mcp/chatgpt` is OpenAI's, which leaves out the
// tools its rules bar.
import { DEPLOY_RECEIPTS, IDEMPOTENCY } from '@yaks/api/headers'
import { VIA } from '@yaks/api'
import { doorOf } from '@yaks/durable-object/door'
import type { NamedTool, Tool } from '@yaks/graph'
import { toolName } from '@yaks/graph/call'
import { minted as isEid } from '@yaks/graph/identity'
import { tier } from '@yaks/graph/tools'
import { apart } from '@yaks/identity/admission'
import { type Asking, unauthorized } from '@yaks/identity/asking'
import { narrowed } from '@yaks/identity/grants'
import type { Caller } from '@yaks/identity/session'
import {
  door,
  erred,
  type Exchange,
  heardIn,
  listing,
  mcp,
  misread,
  roster,
  rosterVersion,
  type Rpc,
  type Server,
} from '@yaks/mcp'
import type { attachSkills } from '@yaks/mcp/skills'
import { isTestAddress } from '@yaks/platform/bots'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Host, url as hostUrl } from '@yaks/platform/host'
import { UNNAMED } from '@yaks/platform/instrument'
import { says } from '@yaks/platform/routes'
import { QUERY_GUIDE } from '@yaks/store/query-refusal'
import { type Composition, ROWS } from '@yaks/store/store-composition'
import type { Reach } from '@yaks/store/store-reach'
import { refuse } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import { background, caught, failing } from '@yaks/workerd/defects'
import { source, within } from '@yaks/workerd/rate'
import { type Clock, clock, timed } from '@yaks/workerd/timing'
import { READS, scope } from './anon.ts'
import {
  type AppRoster,
  type Entry,
  names,
  picked,
  section,
} from './app-roster.ts'
import { ledger } from './call-ledger.ts'
import type { CodeTools } from './code-tools.ts'
import {
  activityAgent,
  type Binding,
  binding,
  CLIENT_META,
  conversationIn,
} from './connected-activity.ts'
import { early, observing, type Watching } from './connector-activity.ts'
import { newsOf } from './connector-news.ts'
import {
  agentOf,
  clientOf,
  instrumentOf,
  knockLane,
  minted,
  needsReach,
  scopeFor,
} from './connector-request.ts'
import { type ServingHost, servingOf } from './connector-serving.ts'
import { connectorPath, listingOf, withholdsOf } from './listings.ts'
import type { Outside } from './person-said.ts'
import {
  activityFinished,
  knocksAt,
  listen,
  repeatedRefusal,
  rostered,
  said,
  type WireEnv,
  wireOf,
} from './person-wire.ts'
import { SIGNIN } from './preauth.ts'
import { callNow, carried, CARRIER } from './tool-by-name.ts'

let json = (status: number, body: unknown) => Response.json(body, { status })

// What the yak CLI is called as an agent.
let CLI = activityAgent('yak')

type Mounting = Parameters<typeof mcp>[0]

/** What the door reads of its host's settings. */
export type ConnectorEnv = Host & WireEnv & {
  SESSION_SECRET?: string
  TOOL_RATE?: Parameters<typeof within>[0]
  OUTLAST?: unknown
  commerceRestricted?: true
}

/** One call's caller, as the door opens it. The host's own tools may keep more
 * on it. */
export type ConnectorCtx<E> = {
  env: E
  dir: Directory
  /** a fresh view of the directory, narrowed as the credential is */
  reopen?: () => Directory
  /** the caller, empty where nobody is signed in */
  person: string
  who?: Caller
  /** where a caller who has not signed in is calling from */
  source?: string
  activity?: Binding
  activityLink?: (call: string, space: string, open: unknown) => void
  activityApp?: (app: App) => void
  mcpSession?: string
  knockRecipient?: string
  clock?: Clock
  /** hears that a caller who writes has entered a space */
  ahead?: (space: Space, who: Who) => void
  /** its callers give up on a call after about a minute */
  outlast?: true
  receipt?: string
  /** the conversation outside the platform a call came from */
  talk?: Outside
  /** keeps the person's words a call passed on */
  saying?: (words: string, space: string) => void
  telling?: (words: string, space: Space) => Promise<void>
  roster?: { version: string; names: string[] }
  listed?: () => NamedTool[]
  standing?: () => Promise<string>
}

/** Whose work a call is, and the person's words where it carries them. */
export type CallWork = { talk: Outside; words?: string }

/** What a host lends its connector. */
export type ConnectorHost<E extends ConnectorEnv> =
  & Pick<
    Composition<ConnectorCtx<E>>,
    'named' | 'reaching' | 'connected' | 'searching'
  >
  & Pick<Asking<E>, 'asking'>
  & Pick<CodeTools<ConnectorCtx<E>>, 'coded'>
  & Pick<AppRoster<ConnectorCtx<E>>, 'standing'>
  & {
    directory: (env: E) => Directory
    /** the platform's own tools */
    tools: (NonNullable<ReturnType<Watching['tool']>> & { name: string })[]
    /** what it serves beside its tools */
    beside: Omit<
      ServingHost<ConnectorCtx<E>, Entry>,
      | 'names'
      | 'picked'
      | 'section'
      | 'apart'
      | 'repeatedRefusal'
      | 'rostered'
      | 'said'
    >
    /** every app the caller reads */
    inReach: (ctx: ConnectorCtx<E>) => Promise<Reach[]>
    /** the tools of the caller's own MCP servers */
    connectedTools: (ctx: ConnectorCtx<E>) => Promise<Tool[]>
    /** what a tool declares about signing in */
    asked: (tool: { name: string }) => ReturnType<
      NonNullable<Extract<Mounting['security'], (...args: never[]) => unknown>>
    >
    /** the app a signed-out read names, where anyone may read it */
    opened: (
      ctx: ConnectorCtx<E>,
      args: Record<string, unknown>,
    ) => Promise<Reach[]>
    /** what anybody may read before signing in */
    answer: (method: string, params: Record<string, unknown>, env: E) => unknown
    instructions: (env: E) => string
    /** the guide page documenting a component */
    pageFor: (comp: string, env: E) => ReturnType<
      NonNullable<Mounting['guide']>
    >
    /** its name, description and picture */
    serverInfo: (env: E) => Pick<
      Mounting,
      'name' | 'title' | 'version' | 'description' | 'websiteUrl' | 'icons'
    >
    /** the release being served */
    version: (env: E) => string
    report: (
      ctx: ConnectorCtx<E>,
      client?: string,
    ) => NonNullable<Mounting['report']>
    refused: (ctx: ConnectorCtx<E>) => Mounting['refused']
    /** what each group of commands is, a line each */
    groupLines: (report: NonNullable<Mounting['report']>) => Mounting['nouns']
    /** the skills of the spaces the caller writes in */
    skills: (
      ctx: ConnectorCtx<E>,
    ) => ReturnType<
      Extract<Parameters<typeof attachSkills>[1], (...args: never[]) => unknown>
    >
    /** has the call followed as work on an app */
    followed: (ctx: ConnectorCtx<E>, work?: CallWork) => unknown
    /** what a followed call's task still lacks, once its tool succeeded */
    settled: (
      ctx: ConnectorCtx<E>,
      tool: string,
    ) => Promise<string | undefined> | undefined
    /** the person's own machine, through a space's tunnel */
    machine: (
      env: E,
      space: string,
      person: string,
      pinned: { tunnel: string; service: string },
    ) => Promise<typeof fetch | null | undefined>
    /** begin reading what is unseen in a space */
    foresee: (env: E, space: Space, who: Who) => void
    /** the person was active */
    used: (env: E, person: string) => void
  }

let knockInbox = (
  env: WireEnv,
  who: Caller,
  recipient: string | undefined,
  method: string,
  body: unknown,
) => {
  if (!recipient) return json(400, { error: 'A local session is required.' })
  if (method == 'GET') return knocksAt(env, who.person, recipient)
  let ids = (body as { knocks?: unknown } | null)?.knocks
  if (
    !Array.isArray(ids) || ids.length > 20 ||
    ids.some((id) => typeof id != 'string' || !id || id.length > 200)
  ) return json(400, { error: 'Give the IDs of the notices you received.' })
  return knocksAt(env, who.person, recipient, ids)
}

// Whose work a call is: an agent's, in a conversation its client names or, for
// one that keeps a session for each, that session. The CLI's session is one
// command's, and a page of ours is the person themselves.
let workOf = (
  rpc: Rpc,
  talk: Outside,
  agent?: string,
  session?: string,
): CallWork | undefined => {
  if (!agent) return
  let named = conversationIn(metaOf(rpc))
  if (!named && (!session || talk.agent == CLI)) return
  let [words] = heardIn(
    (rpc.params?.arguments ?? {}) as Record<string, unknown>,
  )
  return { talk, ...words ? { words } : {} }
}

let metaOf = (rpc: Rpc) =>
  rpc.params?._meta as Record<string, unknown> | undefined

// The outside conversation a call came from, as near as its client says.
let talkOf = (
  auth: Caller,
  rpc: Rpc,
  agent = '',
  session?: string,
): Outside => {
  let meta = metaOf(rpc)
  let cli = meta?.[CLIENT_META] == 'yak' || agent.toLowerCase() == 'yak'
  let named = conversationIn(meta)
  return {
    agent: activityAgent(cli ? 'yak' : agent),
    ...cli && named && isEid(named) ? { run: named } : {},
    conversation: binding(
      auth.person,
      auth.connection ?? auth.grant ?? auth.agent ?? auth.via ?? '',
      conversationIn(meta),
      session,
    ).group,
  }
}

/** The connector's door over what a host lends. */
export let connectorDoor = <E extends ConnectorEnv>(
  host: ConnectorHost<E>,
): (req: Request, env: E) => Promise<Response> => {
  let {
    answer,
    asked,
    asking,
    coded,
    connected,
    connectedTools,
    followed,
    foresee,
    groupLines,
    inReach,
    instructions,
    named,
    opened,
    pageFor,
    reaching,
    refused,
    report,
    searching,
    serverInfo,
    settled,
    skills,
    standing,
    version,
  } = host
  let { current, extend, ahead, hears, retryAdvice, noticed, told } = servingOf<
    ConnectorCtx<E>,
    Entry
  >({
    ...host.beside,
    names,
    picked,
    section,
    apart,
    repeatedRefusal,
    rostered,
    said,
  })

  // The MCP server itself, built per request around the person the edge
  // verified: the caller's whole reach as one graph, the platform's tools on it
  // as a plugin, and the same `Authenticate` callback every other way into this
  // data uses — here it has already run, so it returns what the edge decided.
  //
  // It returns the handler and the tool list it is about to serve (T-34277): the
  // tool names, and the version naming them, which `initialize` records for this
  // session and every later call is compared against.
  let serving = async (
    ctx: ConnectorCtx<E>,
    session: string,
    rpc: Rpc,
    observation?: ReturnType<typeof observing>,
    asked?: string,
    limits: ReturnType<typeof listingOf> = {},
  ) => {
    // Each read made before any tool runs is a named stage on the call's
    // `Server-Timing` (@yaks/workerd/timing): this runs on every call, so what it costs is
    // the floor under every write (T-34986). The reach is a fixed number of
    // directory reads however many spaces and apps it holds (T-35479).
    let c = ctx.clock ?? clock()
    let selected = scopeFor(rpc)
    let reach = selected
      ? [await c.time('reach', () => named(ctx, selected))]
      : needsReach(rpc)
      ? await c.time('reach', () => inReach(ctx))
      : undefined
    // What the apps in reach report about themselves (@yaks/connector/app-roster, T-34425):
    // every one of them named, with what it holds and its own commands. That
    // list is carried in the instructions, which is what a model reads before it
    // reads anything else, so an app already made is found rather than made a
    // second time. What an app's owner wrote beside it, and what they have said
    // in this space, is `about`'s answer instead (T-34632): an MCP client treats
    // the instructions and the tool list as the platform's own, and somebody
    // else's prose there reads as an attempt to steer the model rather than as
    // their own notes.
    //
    // Each is read only by the exchange that says it — `initialize` the roster,
    // `about` the notes, a prompt the apps — and once (@yaks/connector/app-roster): every other
    // call reads no app's notes and no space's memories.
    let stood = standing(ctx, reach)
    ctx.standing = stood.notes
    // The caller's reach as one graph. A store's vocabulary is read once per
    // request (hops.ts `recall`), and the roster reads the same declarations.
    let graph = await c.time('reaching', () => reaching(ctx, reach ?? []))
    let opts = {
      // The generic tier and the platform's verbs over the caller's reach
      // (agent.ts `connected`), as the Operator lists them too.
      ...connected(ctx, reach ?? [], graph),
      // Where the call about to be served is recorded (@yaks/connector/call-ledger): its own
      // in-memory graph, because the one above is a composition over other
      // people's stores and a question is not their data.
      calls: ledger(graph),
      authenticate: () => ({
        by: ctx.person,
        ...(ctx.who?.instrument ? { via: ctx.who.instrument } : {}),
      }),
      report: report(ctx, clientOf(session)),
      nouns: groupLines(report(ctx, clientOf(session))),
      // A refusal is no defect, and reaches Shep in the hour's report
      // instead (refusals.ts), with the space the call was made in.
      refused: refused(ctx),
      // The name, the one-line description and the picture, from the one place
      // they are written (@yaks/site/crawlers connector, T-34415): a client that reads
      // `serverInfo` shows this connector with a face, and nobody has to type
      // any of it into a form.
      ...serverInfo(ctx.env),
      // Said for `initialize` only, the one reply that carries them (@yaks/mcp
      // `instructed`).
      instructions: async () => {
        let apps = await stood.text()
        return [
          limits.note,
          instructions(ctx.env),
          callNow(ctx.roster?.names),
          apps,
        ].filter(Boolean).join('\n\n---\n\n')
      },
      // What a row here is, `kind` beside its components (agent.ts `ROWS`), so
      // a client checking an answer against its tool's listing finds it fits.
      answer: ROWS,
      limits,
      // What this connector needs: a token (preauth.ts SIGNIN). A tool that
      // works either way declares that itself and keeps it (tools.ts
      // `security: EITHER`) — which is every tool a stranger may call except the
      // generic reads, and those are anonymous only on the anonymous server
      // below, where they read one named app rather than the whole of somebody's
      // reach.
      security: SIGNIN,
      extend: (server: Server, exchange?: Exchange) =>
        c.time('extend', () => extend(ctx, stood, limits)(server, exchange)),
      // The skills each space the person writes in keeps (@yaks/operator/operator-skills),
      // listed beside the guide's pages.
      skills: async (server: Server, exchange?: Exchange) => {
        let { attachSkills } = await import('@yaks/mcp/skills')
        await attachSkills(server, () => skills(ctx), exchange)
      },
    }
    let shared = coded(opts, ctx, undefined, () => connectedTools(ctx))
    // What this connector lists right now, and the version naming that list.
    // `about` returns both (tools.ts), so a client that suspects its list is old
    // has one call that settles it without reconnecting.
    //
    // A release is the only thing that changes that version (T-34541). Nothing a
    // person does moves this list any more: an app made, an app that grew a
    // component, a deploy that declared a command — all of those are commands
    // and components, and the tools that carry them are the same tools they
    // always were. So the version moves when we deploy, and a client is told its
    // list is stale only when it is.
    let names = roster(shared)
    let listed = { version: rosterVersion(names, version(ctx.env)), names }
    ctx.roster = listed
    let landed = false
    let hear = ctx.person ? hears(ctx, rpc) : undefined
    ctx.saying = hear && ((words, space) =>
      void hear(words, {
        call: { entity: { eid: '' }, call: { args: { space } } },
        started: ctx.env.CLOCK?.now() ?? Date.now(),
      }))
    let retry = retryAdvice(ctx)
    ctx.listed = () => listing(shared).map((t) => ({ ...t, name: toolName(t) }))
    return {
      listed,
      // Every result carries a line when this session connected against an older
      // tool list — the same news `notifications/tools/list_changed` sends to a
      // client holding a stream, put where a client without one will read it —
      // and the platform's answers this agent is owed (@yaks/mcp/stream `Reply`).
      handle: mcp({
        ...shared,
        ...asked ? { asked } : {},
        // The person's own words, from a client with an older tool list.
        personSaid: hear,
        settled: (invocation, result) => {
          landed = result.state == 'returned' || result.state == 'accepted'
          observation?.settled(invocation, result, reach)
        },
        // What a change's task still lacks ends its answer.
        advise: async (call, tool, refusal) =>
          await retry(call, tool, refusal) ??
            (landed ? await settled(ctx, tool) : undefined),
        roster: (_names, invocation) =>
          noticed(
            ctx,
            {
              session,
              ...listed,
              how: callNow(names),
              agent: ctx.knockRecipient ?? ctx.who?.agent ?? '',
              ...ctx.talk && {
                talk: {
                  agent: ctx.talk.agent,
                  conversation: ctx.talk.conversation,
                },
              },
              ...observation ? { activity: observation.start(invocation) } : {},
            },
            c,
            invocation,
          ),
        awaitNotice: true,
        news: ctx.env.WIRE && ((publish) => {
          let ask = wireOf(ctx.env, ctx.person!)
          return newsOf({
            wire: doorOf((req) => ask(() => req)),
            asked: {
              session,
              ...listed,
              agent: ctx.knockRecipient ?? ctx.who?.agent ?? '',
            },
            rostered: (asked) => rostered(ctx.env, ctx.person!, asked),
            // A credential for one space hears nothing of the account's others.
          }, (method) => {
            if (!ctx.who?.space || method.includes('/tools/')) publish(method)
          })
        }),
        // For a client with an older tool list (@yaks/mcp `Options.timing`).
        timing: () => c.header(),
      }),
    }
  }

  // What following a call (@yaks/connector/connector-activity) is lent.
  let watching = (
    env: E,
    dir: Directory,
    person: string,
  ): Watching => ({
    tool: (name) =>
      host.tools.find((tool) => tool.name == name) ??
        tier().find((tool) => tool.name == name),
    machine: async (id) => {
      let space = await dir.at(id)
      if (!space?.tunnel || space.trashed || space.tunnelTrashed) return
      let pinned = { tunnel: space.tunnel.id, service: space.tunnel.service }
      let fetch = await host.machine(env, space.eid, person, pinned)
      if (fetch) return { fetch, space: space.slug, ...pinned }
    },
    finished: (step, delivery) => activityFinished(env, person, step, delivery),
  })

  // The server for a caller who has not signed in (anon.ts, T-34467). It is the
  // same @yaks/mcp server, over a graph with nobody in it:
  //
  //   the platform's tools that declare they need nobody — about, the guide,
  //   the gallery and feedback (tools.ts `security: EITHER`);
  //   the generic READS, scoped to the one public or open app the call names,
  //   which read that app's store exactly as its own page does;
  //   and the whole of the rest of the tool list beside them — the write, the
  //   mail pair, every platform tool — listed as requiring `oauth2` and refusing
  //   the call (anon.ts `barred`, `asked`), so the client has something to offer
  //   the sign-in for and the list is the same one a signed-in caller sees.
  //
  // Claim-later — a stranger writing now and owning it once they sign in — is
  // what would be built here, and is deliberately not: it needs somewhere to
  // hold a write nobody owns yet, and there is nowhere on this platform to put
  // one. Signing in first is the whole of it for now.
  //
  // It serves what @yaks/mcp's `door` lets through signed out: the tool list, and
  // a call to a tool declaring `noauth`. Everything else met the challenge there.
  let stranger = async (
    req: Request,
    rpc: Rpc,
    env: E,
  ): Promise<Response> => {
    let name = rpc.method == 'tools/call' ? String(rpc.params?.name ?? '') : ''
    let ctx: ConnectorCtx<E> = {
      env,
      dir: host.directory(env),
      // Nobody. Everything below reads this as no reach, no membership and no
      // mailbox rather than as a person whose eid happens to be empty
      // (directory.ts `member`, agent.ts `platform`).
      person: '',
      source: source(req),
    }
    // The app a read answers for, resolved before anything is built — so a call
    // that named none, or named one nobody may read, is refused with a message
    // rather than with an empty answer. Listing the tools names no app and needs
    // none: the schemas are the same whichever app is read.
    let args = (rpc.params?.arguments ?? {}) as Record<string, unknown>
    let reach: Reach[] = []
    if (READS.includes(name)) {
      try {
        // A copy: naming the app splits its arguments in place.
        reach = await opened(ctx, { ...args })
      } catch (err) {
        caught(err, { tool: name, request: 'POST /mcp (anonymous)' })
        return erred(rpc.id, err)
      }
    }
    let graph = await reaching(ctx, reach)
    let opts = {
      graph,
      calls: ledger(graph),
      guide: (comp: string) => pageFor(comp, env),
      search: searching(ctx, reach),
      answer: ROWS,
      // Every tool, and what each one declares about signing in (anon.ts
      // `asked`): `EITHER`, both schemes, for what a stranger may call, `oauth2`
      // alone for the rest, which is the field an MCP client reads to offer the
      // sign-in. The write is listed too — signed out it is a tool that refuses
      // rather than a tool that is not there (T-34541), because this list is the
      // one a directory snapshots at submission, and a name missing from that
      // snapshot is a tool the published connector can never offer its signed-in
      // people.
      limits: listingOf(new URL(req.url).pathname),
      security: asked,
      scope: scope(env),
      scopeRequired: ['app'],
      queryGuide: hostUrl(env, QUERY_GUIDE),
      report: report(ctx, clientOf(req.headers.get('mcp-session-id') ?? '')),
      nouns: groupLines(
        report(ctx, clientOf(req.headers.get('mcp-session-id') ?? '')),
      ),
      refused: refused(ctx),
      ...serverInfo(env),
    }
    // No tool-list line and no session: both are a person's own — the roster
    // version names what a client cached at connect, and a stranger's list
    // changes only when we deploy. `about` signed out returns the same text for
    // everyone, which is what makes it safe to answer without knowing who is
    // asking.
    return mcp(coded(opts, ctx)).parsed(req, rpc)
  }

  // The canary (T-37865): a test account's POST here is a defect sent to the tracker
  // as that account's, through the same `reporter` a tool's defect takes, which
  // is how a deploy proves its defects arrive with their tags. Anyone else finds
  // nothing here.
  let CANARY = '/api/defect'
  let canary = async (req: Request, env: E): Promise<Response> => {
    let { who } = await asking(env, req)
    let dir = host.directory(env)
    if (!who || !isTestAddress(await dir.emailAt(who.person) ?? '')) {
      return json(404, { error: { code: 'not_found' } })
    }
    let ctx: ConnectorCtx<E> = { env, dir, person: who.person }
    await report(ctx, 'canary')(
      new Error('a deliberate defect, from a test account'),
      { entity: { eid: CANARY }, call: {} },
      'canary',
    )
    return json(500, { error: { code: 'defect', message: 'sent' } })
  }

  let answered = async (
    req: Request,
    env: E,
    c: Clock,
  ): Promise<Response> => {
    let url = new URL(req.url)
    if (url.pathname == CANARY && req.method == 'POST') return canary(req, env)
    if (!connectorPath(url.pathname)) {
      return json(404, { error: { code: 'not_found' } })
    }
    let limits = listingOf(url.pathname)
    let { commerceRestricted } = limits
    if (commerceRestricted) env = { ...env, commerceRestricted }
    let base = host.directory(env)
    let who = (message?: unknown) =>
      c.time('asking', () =>
        asking(env, req, (who) => {
          let rpc = message as Rpc | null | undefined
          if (
            rpc?.method && !limits.omits?.test(String(rpc.params?.name ?? ''))
          ) {
            void ahead(
              who.space || who.spaceEid
                ? narrowed(base, who.space ?? undefined, who.spaceEid)
                : base,
              who.person,
              carried(rpc) ?? rpc,
            ).catch(() => {})
          }
        }, base))
    if (
      url.searchParams.get('knocks') == '1' &&
      (req.method == 'GET' || req.method == 'POST')
    ) {
      let { who: auth } = await who()
      return auth
        ? knockInbox(
          env,
          auth,
          knockLane(auth, req.headers.get(VIA) ?? ''),
          req.method,
          req.method == 'POST' ? await req.json().catch(() => null) : null,
        )
        : unauthorized(req, env)
    }
    // Who may have what is the package's door (@yaks/mcp `door`): a credential
    // that did not verify, and anything not declared open, is the 401 and its
    // challenge.
    return await door<Caller>({
      authenticate: (_req, message) => who(message),
      unauthorized: (req) => unauthorized(req, env),
      says: says(env),
      serve: (auth, rpc, req) => served(req, env, c, base, auth, rpc),
      // The session's stream (@yaks/mcp/stream), held in an object of the person's own,
      // so a deploy in one request reaches the stream another opened.
      stream: (auth, req) =>
        auth.space
          ? json(403, {
            error: {
              code: 'access',
              message:
                'A credential for one space cannot subscribe to account events',
            },
          })
          : listen(env, auth.person, req),
      open: {
        // Mixed auth is opt-in; every other value keeps discovery protected.
        mixed: () => url.searchParams.get('auth') == 'mixed',
        security: asked,
        // Per source (@yaks/workerd/rate): a stranger's calls cost us store
        // reads and, for feedback, a letter, and there is no person to hold to
        // an allowance.
        admit: async () => {
          if (await within(env.TOOL_RATE, source(req), failing('rate limit'))) {
            return
          }
          throw refuse(
            'limit',
            'Too many calls from one place without signing in. Try again in a ' +
              `minute, or sign in at ${hostUrl(env, '/login')}.`,
          )
        },
        // What this platform is, and the guide, which the web already serves to
        // anybody (preauth.ts): it is given no person and no store.
        answer: (rpc) => answer(rpc.method, rpc.params ?? {}, env),
        serve: (rpc, req) => stranger(req, current(rpc, false), env),
      },
    })(req)
  }

  // One request from a person who signed in.
  let served = async (
    req: Request,
    env: E,
    c: Clock,
    base: Directory,
    auth: Caller,
    rpc: Rpc,
  ): Promise<Response> => {
    let url = new URL(req.url)
    // A tool this client has not listed, called through `command`, is that
    // tool's call from here on, answered as `command` is listed.
    let limits = listingOf(url.pathname)
    let { commerceRestricted } = limits
    let through = limits.omits?.test(CARRIER) ? undefined : carried(rpc)
    if (through) rpc = through
    let knockRecipient = knockLane(auth, req.headers.get(VIA) ?? '')
    // A prompt picked with nothing filled in is a prompt with no arguments, not
    // a malformed call: every one of them still reads correctly that way
    // (prompts.ts `or`), while the schema behind it requires the `arguments`
    // object to be present.
    if (rpc.method == 'prompts/get' && rpc.params?.arguments == null) {
      rpc = { ...rpc, params: { ...rpc.params, arguments: {} } }
    }
    let session = rpc.method == 'initialize'
      ? await minted(rpc.params?.clientInfo, auth.person, env.SESSION_SECRET)
      : req.headers.get('mcp-session-id') ?? ''
    let instrument = await instrumentOf(
      session,
      auth.person,
      env.SESSION_SECRET,
    )
    let agent = auth.via != 'session' ? agentOf(auth, session) : undefined
    let withholds = withholdsOf(url.pathname)
    let who = {
      ...auth,
      ...instrument ? { instrument } : {},
      ...agent ? { agent } : {},
      ...withholds ? { withholds } : {},
      ...commerceRestricted ? { commerceRestricted } : {},
    }
    let observation = env.WIRE
      ? observing(
        watching(env, base, auth.person),
        who,
        rpc,
        instrument || undefined,
      )
      : undefined
    let wrong = misread(rpc)
    if (wrong) {
      early(observation, { state: 'refused', code: wrong.code })
      return erred(rpc.id, wrong)
    }
    rpc = current(rpc, true)
    // Fresh, every read: a tool answers about what a tool just wrote, and the
    // directory's read cache belongs to whichever isolate warmed it
    // (directory.ts). A deploy from anywhere else is news this request has to
    // have (C-32905 item 5). Within the request a line is read once, until the
    // request itself writes to the directory.
    let reopen = () => {
      let dir = host.directory(env)
      return auth.space ? narrowed(dir, auth.space, auth.spaceEid) : dir
    }
    let dir = auth.space || auth.spaceEid
      ? narrowed(base, auth.space ?? undefined, auth.spaceEid)
      : base
    let receipt = rpc.method == 'tools/call' && rpc.params?.name == 'app_deploy'
      ? req.headers.get(IDEMPOTENCY) ?? ''
      : ''
    // The person is active whatever the call does: an assistant's tool calls
    // are theirs (the directory's "last active", @yaks/directory/used).
    let ctx: ConnectorCtx<E> = {
      env,
      // A grant narrowed to one space is narrowed here, over the directory every
      // tool reads membership out of (@yaks/identity/grants `narrowed`), so the
      // narrowing holds for the generic tier, the platform tier and an app's own
      // tools at once rather than tool by tool.
      dir,
      reopen,
      person: auth.person,
      who,
      activity: observation?.bound,
      activityLink: observation?.link,
      activityApp: observation?.app,
      mcpSession: instrument || undefined,
      knockRecipient,
      clock: c,
      // A write's answer ends with what is unseen in its space (agent.ts
      // `answered`), and this request counts its reads (hops.ts), so that
      // reading begins as soon as the write knows its space.
      ahead: (space, who) => foresee(env, space, who),
      // A connector gives a call about a minute; a release may take longer.
      outlast: true,
      receipt: isEid(receipt) ? receipt : undefined,
    }
    if (rpc.method == 'tools/call') {
      ctx.talk = talkOf(auth, rpc, agent, instrument || undefined)
      ctx.telling = (words, space) => told(ctx, words, {}, space)
      followed(ctx, workOf(rpc, ctx.talk, agent, instrument || undefined))
    }
    // The session id, per the transport: minted at `initialize` and sent back by
    // the client on every later request. It names which of this person's streams
    // is which (the GET above), and which roster this client cached (@yaks/mcp/stream
    // `roster`). It is not required — a POST carries its own
    // answer to who is asking, and a client that has never seen this header
    // still works, sharing the nameless session with every other such client.
    // Building the reach and tool schemas is read-only. If a directory commit
    // overtakes it, discard the entire provisional reach, not just its epoch.
    let built: Awaited<ReturnType<typeof serving>> | undefined
    for (let attempt = 0; !built; attempt++) {
      ctx.dir = reopen()
      try {
        built = await c.time(
          'door',
          () =>
            serving(
              ctx,
              session,
              rpc,
              observation,
              through && CARRIER,
              limits,
            ),
        )
      } catch (error) {
        if (error instanceof CallError) {
          early(observation, { state: 'refused', code: error.code })
          return timed(erred(rpc.id, error), c)
        }
        if (
          attempt >= 2 || error == null || typeof error != 'object' ||
          !('status' in error) || error.status != 503
        ) {
          early(observation, { state: 'failed' })
          throw error
        }
      }
    }
    let out = timed(
      await built.handle.parsed(req, rpc),
      c,
    )
    if (rpc.method == 'tools/call' && auth.person) {
      host.used(env, auth.person)
    }
    if (env.OUTLAST) out.headers.set(DEPLOY_RECEIPTS, '1')
    let hello = rpc.method == 'initialize'
    // A list asked for by nobody in particular is not recorded: it would call
    // every other nameless client's list current.
    let known = session || knockRecipient || agent && agent != UNNAMED
    if (!hello && !(rpc.method == 'tools/list' && known)) return out
    // The list this client is about to cache, remembered for the session it is
    // caching it under: every later reply is compared against this, so a client
    // that listed again on hearing its tools moved is told no more. Nothing
    // here waits for it — a call that overtakes it finds the session unrecorded,
    // which the Wire records silently against the same list.
    background(
      rostered(env, auth.person, {
        session,
        agent: knockRecipient ?? agent ?? '',
        ...built.listed,
        init: true,
      })
        .then(() => {}, (e) => caught(e, { request: 'POST /mcp roster' })),
    )
    if (!hello) return out
    let named = new Response(out.body, out)
    named.headers.set('mcp-session-id', session)
    return named
  }

  // The entry point, with the stopwatch and the round-trip tally running
  // (@yaks/workerd/timing, hops.ts): `answered` below is the whole call, and everything it
  // awaits counts its hops here, so `Server-Timing` reports both where the time
  // went and how many trips it took to get there.
  return (req: Request, env: E): Promise<Response> => {
    let c = clock()
    return c.counting(() => answered(req, env, c))
  }
}
