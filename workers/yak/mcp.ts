import { type Entry, names, picked, section } from '@yaks/connector/app-roster'
import { standing } from './standing.ts'
import { lentStore } from './machine.ts'
import { gitLoan } from '@yaks/directory/directory-git'
import { type AppWork, followed } from './app-following.ts'
import { CLI } from '@yaks/operator/app-working'
import type { Outside } from '@yaks/connector/person-said'
import {
  activityAgent,
  binding,
  CLIENT_META,
  conversationIn,
} from '@yaks/connector/connected-activity'
import { servingOf } from '@yaks/connector/connector-serving'
import {
  early,
  observing,
  type Watching,
} from '@yaks/connector/connector-activity'
import {
  agentOf,
  clientOf,
  instrumentOf,
  knockLane,
  minted,
  needsReach,
  scopeFor,
} from '@yaks/connector/connector-request'
import { CallError } from '@yaks/tools/errors'
import { DEPLOY_RECEIPTS, IDEMPOTENCY } from '@yaks/api/headers'
import { VIA } from '@yaks/api'
import { minted as isEid } from '@yaks/graph/identity'
import { copyOf } from '@yaks/directory/directory-copy'
// The connector (D-32318 §The agent door): `POST /mcp` at the apex, an MCP
// server over Streamable HTTP — one JSON-RPC request in, one JSON reply out,
// no session held — so a restart strands nobody and a Worker isolate holds
// nothing between calls except a stream a client is holding open: `GET /mcp`
// is that stream (@yaks/mcp/stream), and what is sent down it is
// `notifications/resources/list_changed` when the pages an app's commands draw
// in move (T-33004), the three lists when it resumes on another release, and
// the tool list when a call finds it is not the one the client cached. A client
// of revision 2026-07-28 holds `subscriptions/listen` instead, and hears the
// same down that (@yaks/connector/connector-news).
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
//                      plugin's tools (agent.ts `platform`) rather than read
//                      from a table here
//
// The tool list is fixed (T-34541): the same names, in the same order, for
// every caller — anonymous, signed in, one app or thirty. What an app of the
// person's own declares is not a tool but a command (declared.ts), listed by
// `commands` and run by `command`, because a directory snapshots this list
// when a connector is submitted and serves that snapshot forever: a per-caller
// name in it is a name the published connector can never match. Nothing is
// dropped for want of a token either — a tool a stranger may not call is
// listed as requiring `oauth2` and refuses the call (anon.ts `barred`).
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
// added by the tool now (agent.ts), not here.
//
// Who is asking is identity.ts's `asking`: the platform session cookie a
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
// video or audio models (@yaks/connector/listings). `/mcp/chatgpt` is OpenAI's, which leaves out the
// tools its rules bar.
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
import { coded } from './agent-code.ts'
import { connectedTools } from './connected-mcp.ts'
import { connected, named, reaching, ROWS, searching } from './agent.ts'
import { asked, opened } from './anon.ts'
import { READS, scope } from '@yaks/connector/anon'
import * as dirPart from './directory.ts'
import { directory } from './directory.ts'
import { bound, type Env } from './env.ts'
import { ledger } from '@yaks/connector/call-ledger'
import { instructions, pageFor } from '../../plugins/yaks-app/guide.ts'
import { asking } from './asking.ts'
import type { Caller } from '@yaks/identity/session'
import { unauthorized } from '@yaks/identity/asking'
import { narrowed } from '@yaks/identity/grants'
import { callNow, carried, CARRIER } from '@yaks/connector/tool-by-name'
import { connectorPath, listingOf, withholdsOf } from '@yaks/connector/listings'
import { inReach, listViews, readView } from './declared.ts'
import { answer, docs, guideText } from './preauth.ts'
import { SIGNIN } from '@yaks/connector/preauth'
import type { Reach } from './reach.ts'
import { PROMPTS, WORK } from '../../plugins/yaks-app/prompts.ts'
import { says } from '@yaks/platform/routes'
import { connector } from '@yaks/site/crawlers'
import { VERSION } from '@yaks/directory/running'
import { type Ctx, TOOLS } from './tools.ts'
import { tier } from '@yaks/graph/tools'
import { toolName } from '@yaks/graph/call'
import {
  activityFinished,
  knocksAt,
  listen,
  repeatedRefusal,
  rostered,
  said,
  wireOf,
} from '@yaks/connector/person-wire'
import { doorOf } from '@yaks/durable-object/door'
import { newsOf } from '@yaks/connector/connector-news'
import { UNNAMED } from '@yaks/platform/instrument'
import { type Clock, clock, timed } from '@yaks/workerd/timing'
import { background, caught, failing } from '@yaks/workerd/defects'
import { admitted, hearing } from './refusals.ts'
import { isTestAddress } from '@yaks/platform/bots'
import { apart, defaultSpace, reporter, seatIn } from './tool.ts'
import { groupLines } from './vocab.ts'
import { refuse } from '@yaks/tools/arguments'
import { inApp } from '@yaks/operator/operator-graph-tools'
import { url as hostUrl } from '@yaks/platform/host'
import { QUERY_GUIDE } from '@yaks/store/query-refusal'
import { source, within } from '@yaks/workerd/rate'
import { addressDoor } from '@yaks/directory/app-address-door'
import { foresee } from './unseen.ts'
import { scheduleUse } from '@yaks/directory/used'

let json = (status: number, body: unknown) => Response.json(body, { status })

// What it serves beside its tools (@yaks/connector/connector-serving), over the
// guide, the person's stores and their Wire.
let { current, extend, ahead, hears, retryAdvice, noticed } = servingOf<
  Ctx,
  Entry
>({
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
  keep: async (ctx, { space, role }, said) => {
    let { storeSaid } = await import('./build-door.ts')
    let agent = ctx.who?.agent
    return await storeSaid(
      ctx.env,
      space,
      { person: ctx.person, role, ...agent ? { agent } : {} },
      said,
    )
  },
  machine: async (ctx, space) => {
    let { machine } = await import('./tunnel.ts')
    return await machine(ctx.env, space.eid, ctx.person, {
      caller: 'connector',
      own: true,
    })
  },
})

// The release this connector is serving: Cloudflare's per-deploy version id, which
// the runtime mints on every deploy — so a release moves the roster version
// with no file edit. Absent under `wrangler dev` and the workerd probes, where
// the human VERSION stands in.
let markOf = (env: Env) => env.CF_VERSION_METADATA?.id ?? VERSION

let knockInbox = (
  env: Env,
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

// The MCP server itself, built per request around the person the edge
// verified: the caller's whole reach as one graph, the platform's tools on it
// as a plugin, and the same `Authenticate` callback every other way into this
// data uses — here it has already run, so it returns what the edge decided.
//
// It returns the handler and the tool list it is about to serve (T-34277): the
// tool names, and the version naming them, which `initialize` records for this
// session and every later call is compared against.
let serving = async (
  ctx: Ctx,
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
    report: reporter(ctx, clientOf(session)),
    nouns: groupLines(reporter(ctx, clientOf(session))),
    // A refusal is no defect, and reaches Shep in the hour's report
    // instead (refusals.ts), with the space the call was made in.
    refused: hearing(ctx.env, admitted(ctx)),
    // The name, the one-line description and the picture, from the one place
    // they are written (@yaks/site/crawlers connector, T-34415): a client that reads
    // `serverInfo` shows this connector with a face, and nobody has to type
    // any of it into a form.
    ...connector(ctx.env),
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
      c.time('extend', () => extend(ctx, stood)(server, exchange)),
    // The skills each space the person writes in keeps (@yaks/operator/operator-skills),
    // listed beside the guide's pages.
    skills: async (server: Server, exchange?: Exchange) => {
      let { attachSkills } = await import('@yaks/mcp/skills')
      let { spaceSkills } = await import('@yaks/operator/operator-skills')
      let { storeSkills } = await import('./build-door.ts')
      await attachSkills(server, async () =>
        spaceSkills(
          await ctx.dir.seats(ctx.person!),
          (space, role) => storeSkills(ctx, space, role),
        ), exchange)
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
  let listed = { version: rosterVersion(names, markOf(ctx.env)), names }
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
          (landed ? await ctx.following?.settled(tool) : undefined),
      roster: (_names, invocation) =>
        noticed(ctx, {
          session,
          ...listed,
          how: callNow(names),
          agent: ctx.knockRecipient ?? ctx.who?.agent ?? '',
          ...observation ? { activity: observation.start(invocation) } : {},
        }, c),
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

// Whose work a call is: an agent's, in a conversation its client names or, for
// one that keeps a session for each, that session. The CLI's session is one
// command's, and a page of ours is the person themselves.
let workOf = (
  rpc: Rpc,
  talk: Outside,
  agent?: string,
  session?: string,
): AppWork | undefined => {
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

// What following a call (@yaks/connector/connector-activity) is lent.
let watching = (
  env: Env,
  dir: ReturnType<typeof directory>,
  person: string,
): Watching => ({
  tool: (name) =>
    TOOLS.find((tool) => tool.name == name) ??
      tier().find((tool) => tool.name == name),
  machine: async (id) => {
    let space = await dir.at(id)
    if (!space?.tunnel || space.trashed || space.tunnelTrashed) return
    let { machine } = await import('./tunnel.ts')
    let pinned = { tunnel: space.tunnel.id, service: space.tunnel.service }
    let fetch = await machine(env, space.eid, person, {
      caller: 'connector',
      own: true,
    }, pinned)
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
  env: Env,
): Promise<Response> => {
  let name = rpc.method == 'tools/call' ? String(rpc.params?.name ?? '') : ''
  let ctx: Ctx = {
    env,
    dir: directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      git: gitLoan(lentStore(env)),
      copy: copyOf(env),
      time: env.CLOCK,
    }),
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
    report: reporter(ctx, clientOf(req.headers.get('mcp-session-id') ?? '')),
    nouns: groupLines(
      reporter(ctx, clientOf(req.headers.get('mcp-session-id') ?? '')),
    ),
    refused: hearing(env),
    ...connector(env),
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
let canary = async (req: Request, env: Env): Promise<Response> => {
  let { who } = await asking(env, req)
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env), {
    git: gitLoan(lentStore(env)),
    copy: copyOf(env),
    time: env.CLOCK,
  })
  if (!who || !isTestAddress(await dir.emailAt(who.person) ?? '')) {
    return json(404, { error: { code: 'not_found' } })
  }
  let ctx: Ctx = { env, dir, person: who.person }
  await reporter(ctx, 'canary')(
    new Error('a deliberate defect, from a test account'),
    { entity: { eid: CANARY }, call: {} },
    'canary',
  )
  return json(500, { error: { code: 'defect', message: 'sent' } })
}

let appAddress = addressDoor<Env>({
  asking,
  directory: (env) => directory(bound(env.DIRECTORY, dirPart.fetch, env)),
})

// The entry point, with the stopwatch and the round-trip tally running
// (@yaks/workerd/timing, hops.ts): `answered` below is the whole call, and everything it
// awaits counts its hops here, so `Server-Timing` reports both where the time
// went and how many trips it took to get there.
export let fetch = (req: Request, env: Env): Promise<Response> => {
  let c = clock()
  return c.counting(() => answered(req, env, c))
}

let answered = async (
  req: Request,
  env: Env,
  c: Clock,
): Promise<Response> => {
  let url = new URL(req.url)
  if (url.pathname == CANARY && req.method == 'POST') return canary(req, env)
  if (url.pathname == '/api/app') return appAddress(req, env)
  if (!connectorPath(url.pathname)) {
    return json(404, { error: { code: 'not_found' } })
  }
  let limits = listingOf(url.pathname)
  let { commerceRestricted } = limits
  if (commerceRestricted) env = { ...env, commerceRestricted }
  let base = directory(bound(env.DIRECTORY, dirPart.fetch, env), {
    git: gitLoan(lentStore(env)),
    copy: copyOf(env),
    time: env.CLOCK,
  })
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
  env: Env,
  c: Clock,
  base: ReturnType<typeof directory>,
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
    let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      git: gitLoan(lentStore(env)),
      copy: copyOf(env),
      time: env.CLOCK,
    })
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
  let ctx: Ctx = {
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
    scheduleUse(lentStore(env), auth.person)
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
