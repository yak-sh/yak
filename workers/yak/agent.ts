import { callsOf } from '@yaks/connector/connector-calls'
export { looks } from '@yaks/connector/connector-calls'
import {
  defaultSpace,
  inApp,
  inAppRows,
  inSpace,
  reacquire,
  runOf,
  SPACE,
  timedFor,
  unavailable,
} from './tool.ts'
import { type Plugin, type Tool } from '@yaks/graph'
// The agent door's two halves (T-33812), so mcp.ts is a mount and nothing
// else: the caller's reach as one `Graph`, and the platform's own tools as a
// `Plugin` on it.
//
// @yaks/mcp brings the generic tier — graph_apply, graph_query, graph_show,
// graph_schema and search — derived from the loaded vocabulary, with a schema
// per tool, so nothing here writes a bundle by hand. What it cannot bring is
// the platform: space_new, the app_* family, domain_*, member_*, feedback and
// about are this place's own verbs, and a plugin is how a graph grows verbs.
// mail_list is a second such plugin (@yaks/mail/list-tool) — an app's own mailbox, said
// in the tool list so nobody confuses it with a person's.
// One server lists every tier because all of them are `Tool`s.
//
// The graph is A composition, not a database. A person's data lives in one
// Store object per app (graph.ts), an entity spans several, and @yaks/reach,
// with each store a member (reach.ts), asks them all and merges one bundle per
// eid. `reaching()` wears that as the `Graph` @yaks/mcp takes: `read` is the fan-out, `apply` is the
// routed write, and `storage` answers the one identity read `graph_show`
// makes. Everything a Graph does that a composition cannot — DDL, a
// transaction — throws rather than pretending, because nothing calls it.
//
// The vocabulary is every reachable app's `vocab.json` merged over the core
// documents, first declaration winning, which is the same rule a word's HOME
// follows (tools.ts `homesIn`): the schema an agent reads is the words it can
// actually write.
import { draftVocab } from '@yaks/release/draft-word'
import { TURN } from '@yaks/release/release-record'
import { r2RawObjects } from '@yaks/platform/bucket'
import { at } from '@yaks/store/store-reach'
import { barred, openly } from '@yaks/connector/anon'
import { confined } from '@yaks/directory/newcomer'
import { mailList } from '@yaks/mail/list-tool'
import { apex } from '@yaks/platform/host'
import { mailbox } from '@yaks/platform/platform-helpers'
import { packageTools } from './package-tools.ts'
import { connectorRows } from './connector-tools.ts'
import {
  composed,
  located,
  read,
  restore,
  routed as routedTo,
  trashed,
  vocabAt,
  watch,
  written,
} from './reach.ts'
import { compositionOf } from '@yaks/store/store-composition'
export { ROWS } from '@yaks/store/store-composition'
import { narrowed } from './reach.ts'
import { queried } from './store-api.ts'
import { declarationsFor } from './declaration.ts'
import { elapsed } from '@yaks/workerd/hops'
import { titling } from '@yaks/identity/session'
import { type Ctx, type Tool as Sugar, TOOLS } from './tools.ts'
import { ceiling, news as told, serve } from './unseen.ts'
import { callNow } from '@yaks/connector/tool-by-name'
import { appVocab, platformVocab, wordAdvice } from './vocab.ts'
import { operatorDoc } from '@yaks/operator/vocab'
import { inReach } from './declared.ts'
import { AIM, NARROW, pageFor, UNDO } from '../../plugins/yaks-app/guide.ts'
import { outlasted } from '@yaks/connector/outlasted-call'
import { runKey } from '@yaks/connector/outlast-home'
import { type Target } from '@yaks/feedback/session'
import { rememberApp } from '@yaks/connector/person-wire'
import { attachmentCore } from '@yaks/operator/operator-graph-tools'
import { writes } from '@yaks/member'
import { holding } from '@yaks/operator/operator-holding'
import { asCaller } from '@yaks/platform/caller'
import { storeApply, storeQuery } from './build-door.ts'
import { operatorsHost } from './operator-tools.ts'

/**
 * The platform's verbs, as a plugin on the caller's graph: the whole tool
 * table, for everybody, and for a newcomer only the ones that build
 * (@yaks/directory/newcomer `confined`). It contributes no components — the words are the apps'
 * own — only tools, and every one of them is bound to the person asking.
 *
 * With nobody asking it is the same list (T-34541): a tool that needs a token
 * (anon.ts `openly` says which do not) is listed saying `oauth2` and refuses
 * the call (anon.ts `barred`), rather than being dropped. One roster, in one
 * order, whoever is asking — which is what a directory that snapshots
 * `tools/list` at submission and serves it forever needs from us
 * (declared.ts). The names a directory listed and no tool carries any more
 * are among them, declared by the package whose tool each one runs: a
 * client installed from that directory checks `tools/list` before it calls a
 * name its snapshot holds, and refuses one it does not find there.
 */
export let platform = (ctx: Ctx): Plugin => {
  let bound = (t: Sugar) =>
    ctx.person || openly(t) ? sugared(ctx, t) : barred(sugared(ctx, t), ctx.env)
  let signed = (t: Tool) => ctx.person ? confined(ctx, t) : barred(t, ctx.env)
  return {
    name: 'yak/platform',
    tools: [
      ...TOOLS.filter((t) => !t.surfaces || ctx.surface != 'operator')
        .map(bound),
      ...packageTools(ctx).map(signed),
      ...connectorRows(ctx).map(signed),
    ],
  }
}

/**
 * `mail_list` (@yaks/mail/list-tool), as a second plugin. It is apart from
 * the table above because it answers the letters themselves as bundles, where
 * every other verb there answers words. Sending is @yaks/mail's `mail_send`,
 * among the package tools.
 */
export let post = (ctx: Ctx): Plugin => ({
  name: 'yak/mail',
  tools: [mailList({
    domain: apex(ctx.env),
    space: SPACE,
    open: async (args) => {
      let { space, app, who } = await inApp(ctx, args)
      return {
        address: mailbox(space, app, ctx.env),
        read: (query) => read(ctx.env, [{ space, app, who }], query),
      }
    },
  })],
})

// The caller's reach as one graph (@yaks/store/store-composition). Each
// part is asked for when used: these modules load one another.
export let { named, searching, connected, renewing, reachWrite, reaching } =
  compositionOf<Ctx['env'], Ctx>({
    stores: () => ({
      trashed,
      restore,
      read,
      watch,
      composed,
      located,
      vocabAt,
      routed: routedTo,
      written,
    }),
    words: () => ({
      appVocab,
      platformVocab,
      wordAdvice,
      operatorDoc,
    }),
    draftVocab: (ctx, target) =>
      draftVocab(
        r2RawObjects(ctx.env.BLOBS),
        ctx.dir,
        target.app,
        target.who,
        at(target),
      ),
    inReach: (ctx) => inReach(ctx),
    inAppRows: (ctx, args, write) => inAppRows(ctx, args, write),
    inSpace: (ctx, args, write, over) => inSpace(ctx, args, write, over),
    defaultSpace: (ctx) => defaultSpace(ctx),
    // An Operator's turn writes the tasks its own store holds there, whether or
    // not it says `self`, and a content panel reaches its app alone.
    outside: async (ctx, ids, space) => {
      if (ctx.own && (!space || space == ctx.operatorScope?.space)) {
        return await ctx.own(ids)
      }
      if (ctx.operatorScope || ctx.contentApp || !ctx.person) return
      let seats = (await ctx.dir.seats(ctx.person)).filter((s) =>
        writes(s.role) && !s.space.trashed && (!space || s.space.eid == space)
      )
      let host = operatorsHost(ctx)
      return holding(
        {
          call: host.call,
          query: (space, who, q) => storeQuery(ctx.env, space, who, q),
        },
        seats.map((s) => ({ space: s.space, who: asCaller(ctx, s.role) })),
        ids,
      )
    },
    unavailable: (error) => unavailable(error),
    queried: (...args) => queried(...args),
    narrowed: (...args) => narrowed(...args),
    titling: (dir, person) => titling(dir, person),
    declarationsFor: (env, apps, person) => declarationsFor(env, apps, person),
    core: (ctx, ...args) =>
      attachmentCore({
        operating: !!ctx.operatorScope,
        own: async (named) => {
          let { space, who } = await inSpace(ctx, named)
          return {
            space,
            who,
            query: (q) => storeQuery(ctx.env, space, who, q),
            apply: (rows) => storeApply(ctx.env, space, who, rows),
          }
        },
        vocab: async () => (await import('./operator-store.ts')).operatorVocab,
      }, ...args),
    plugins: (ctx) => [platform(ctx), post(ctx)],
    guide: () => ({ aim: AIM, undo: UNDO, narrow: NARROW }),
    page: (comp, env) => pageFor(comp, env),
  })

// The tools an Operator runs in the outlasting object rather than in its own
// Durable Object: a preview or a test run waits on other Workers long enough
// that a reset of the Operator's object would otherwise leave the call
// interrupted with no answer (T-8458). A release also reads and compiles the
// app, beside every conversation in the space's isolate and its 128 MB: a
// kill for memory struck during one (bug 31922199).
let OPERATOR_OUTLASTS = new Set(['app_preview', 'app_test', 'app_deploy'])

// A tool called for one person (@yaks/connector/connector-calls).
export let { answered, running, sugared } = callsOf<Ctx>({
  reacquire: (ctx, space) => reacquire(ctx, space, undefined, false),
  serve: (ctx, space, who, apps) =>
    serve(ctx.env, space, who, undefined, false, undefined, apps),
  ceiling: (ctx, space, apps) => ceiling(ctx.env, space, apps),
  news: (ctx, space) => told(ctx.env, space, callNow(ctx.roster?.names)),
  remember: (ctx, session, target) =>
    rememberApp(ctx.env, ctx.person, session, target),
  rejoins: (ctx, t) =>
    !!ctx.env.OUTLAST && !!ctx.operatorScope && OPERATOR_OUTLASTS.has(t.name),
  outlast: (ctx, t, args, { call, session, remember, recover }) => {
    let operator = OPERATOR_OUTLASTS.has(t.name) ? ctx.operatorScope : undefined
    let objects = ctx.outlast || operator ? ctx.env.OUTLAST : undefined
    if (!objects || !t.outlasts) return
    let { by, progress } = t.outlasts
    let key = runOf(args, ctx, by?.map((k) => args[k]))
    let receipt = operator ? call : ctx.receipt
    return elapsed(
      'outlast_wait',
      () =>
        outlasted(
          objects,
          runKey(
            ctx.person,
            t.name,
            ...ctx.env.commerceRestricted ? ['restricted-commerce'] : [],
            ...operator ? [operator.space, ctx.who?.instrument ?? ''] : [],
            key,
          ),
          {
            tool: t.name,
            args,
            person: ctx.person,
            ...(call ? { call } : {}),
            ...(ctx.who ? { who: ctx.who } : {}),
            ...(session ? { mcpSession: session } : {}),
            ...(ctx.appWork ? { work: ctx.appWork } : {}),
            ...(ctx.talk ? { talk: ctx.talk } : {}),
            // An Operator's call is its own receipt: asked again after a reset
            // of the Operator's object, it hears the run it started.
            ...(receipt ? { receipt } : {}),
            ...(recover ? { recover } : {}),
            // An Operator goes on while a call runs, so it waits for the
            // release itself, which its page follows, and not for a handle.
            ...operator && t.name == 'app_deploy' ? { patience: TURN } : {},
            ...operator ? { operator } : {},
          },
          progress,
          ctx.env.SESSION_SECRET,
          timedFor(ctx, call),
          ctx.env.CLOCK,
          remember && ((context) => remember(context as Target)),
        ),
      t.name,
    )
  },
})
