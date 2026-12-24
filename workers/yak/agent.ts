import { fileOperation, writesFiles } from '@yaks/platform/file-operation'
import {
  defaultSpace,
  inAppRows,
  inSpace,
  reacquire,
  runOf,
  timedFor,
  unavailable,
} from './tool.ts'
import { type Bundle, type Eid, type Plugin, type Tool } from '@yaks/graph'
// The agent door's two halves (T-33812), so mcp.ts is a mount and nothing
// else: the caller's reach as one `Graph`, and the platform's own tools as a
// `Plugin` on it.
//
// @yaks/mcp brings the generic tier — graph_apply, graph_query, graph_show,
// graph_schema and search — derived from the loaded vocabulary, with a schema
// per tool, so nothing here writes a bundle by hand. What it cannot bring is
// the platform: space_new, the app_* family, domain_*, member_*, feedback and
// about are this place's own verbs, and a plugin is how a graph grows verbs.
// mail_list is a second such plugin (letters.ts) — an app's own mailbox, said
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
import { argsOf } from '@yaks/graph/call'
import { barred, openly } from './anon.ts'
import { confined } from './newcomer.ts'
import { clock } from '@yaks/workerd/timing'
import { letters } from './letters.ts'
import { packageTools } from './package-tools.ts'
import { connectorRows } from './connector-tools.ts'
import {
  composed,
  located,
  read,
  routed as routedTo,
  trashed,
  vocabAt,
  watch,
  written,
} from './reach.ts'
import { compositionOf } from '@yaks/platform/store-composition'
export { ROWS } from '@yaks/platform/store-composition'
import { narrowed } from './lexicon.ts'
import { queried } from './page-graph.ts'
import { META_STORE } from './directory.ts'
import { declarationsFor } from './declaration.ts'
import { elapsed, routed } from '@yaks/workerd/hops'
import { titling } from './session.ts'
import { type Ctx, type Out, type Tool as Sugar, TOOLS } from './tools.ts'
import { ceiling, news as told, serve } from './unseen.ts'
import { unseenBlock } from '@yaks/tracker/unseen'
import { appVocab, directoryAdvice, platformVocab } from './vocab.ts'
import { apex, type Host, hosted } from '@yaks/platform/host'
import { inReach } from './declared.ts'
import { AIM, NARROW, pageFor, UNDO } from '../../plugins/yaks-app/guide.ts'
import { caught } from '@yaks/workerd/defects'
import { outlasted } from './outlast.ts'
import { runKey } from './outlast-home.ts'
import { followsApp, type Target } from '@yaks/feedback/session'
import { rememberApp } from './stream.ts'
import { attachmentCore } from './attachment-core.ts'

// Keep the declared JSON Schema whole; converting through a partial Zod
// vocabulary lost unions, integer types and constraints before tools/list.
let inputOf = (schema: unknown, env: Host): unknown => {
  if (Array.isArray(schema)) return schema.map((s) => inputOf(s, env))
  if (!schema || typeof schema != 'object') return schema
  return Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [
      key,
      key == 'description' && typeof value == 'string'
        ? hosted(value, env)
        : inputOf(value, env),
    ]),
  )
}

/**
 * A platform tool's answer, as bundles: one entity carrying the sentence it
 * always said, saying which call produced it.
 *
 * These tools answer prose — that is what a platform verb has to say, and the
 * rows it worked on live in a directory nobody's reach holds — so the bundle
 * is `content{body}` with `output{source}` beside it, which is exactly what
 * the vocabulary has for an answer somebody's words. Where a program has
 * something to read in the answer (the files a list names, the roster `about`
 * serves), the tool answers it as data too, and it rides as `output{value}`:
 * the words are for a person and carry more than the answer, so nothing reads
 * them as data (@yaks/tools `valueIn`). A tool whose answer is its value
 * alone says no words, and the bundle is `output{value}` without a body, so
 * a reader of either form reads it once. The bundle is the one output schema
 * every tool declares (@yaks/mcp `answerSchema`).
 *
 * What is unseen in the space it worked in (unseen.ts) rides on the sentence —
 * every break not yet served, once, then the month's ceiling, then what
 * yaks.app changed that bears on its apps (unseen.ts `news`). It rode on the
 * door before (mcp.ts `call`) and rides on the tool now, because the door no
 * longer knows what a space is.
 *
 * Only a call that writes carries it. Serving the block marks each break
 * `notified` and the space told, and a look-up (`looks`) changes nothing a
 * person would notice — so it leaves the news where it is, for the next
 * write or `app_errors` to say, and spends no seat or tracker read on it.
 */
export let answered = async (
  ctx: Ctx,
  out: Out,
  call?: Eid,
  lookup = false,
): Promise<Bundle[]> => {
  // Nobody signed in has no space to be told what is unseen in (anon.ts): the
  // breaks in an app are its members', and a stranger is not one.
  // The breaks and the ceiling are asked of different doors and neither waits
  // on the other, so they are asked together, each a stage on the call's
  // `Server-Timing` (@yaks/workerd/timing).
  let space = out.space
  // Where the call was admitted still stands while the request has written
  // nothing to the directory since that could move routes or permissions
  // (hops.ts `routed`): a sandbox's hold or a meter's count does not (bug
  // 860dea81), a seat or an app does. Its snapshot read
  // the space's apps beside it (tool.ts `entered`). An admin let in over a
  // space they hold no seat in is not one of those it tells.
  let held = ctx.entered
  let kept = space && held && held.space.eid == space.eid &&
      !held.who.administrative && held.routed != null &&
      held.routed == routed(META_STORE)
    ? held
    : undefined
  let currentWho = kept?.who
  let c = ctx.clock ?? clock()
  if (kept) space = kept.space
  else if (space && ctx.person && !lookup && ctx.reopen) {
    // Output metadata is not standing. The tool may have committed a change
    // (including removing its own seat); only a fresh seat gets private news.
    try {
      let seat = space
      let current = await c.time(
        'reseat',
        () => reacquire(ctx, seat, undefined, false),
      )
      space = current.space
      currentWho = current.who
    } catch {
      space = undefined
    }
  }
  let roster = kept?.apps ? Promise.resolve(kept.apps) : undefined
  // The news rides on an answer the tool already earned. A door it is read
  // from that fails (the space's tracker, the directory) is reported and the
  // answer goes out without it: nothing was marked told, so the next write
  // carries it.
  let riding = (stage: string, read: () => Promise<string>) =>
    c.time(stage, read).catch((e) => {
      caught(e, { request: `reply ${stage}`, space: space!.slug })
      return ''
    })
  let news = !space || !ctx.person || lookup ? '' : (await Promise.all([
    riding('breaks', async () => {
      let who = currentWho ??
        { person: ctx.person, role: await ctx.dir.role(space, ctx.person) }
      return unseenBlock(
        await serve(
          ctx.env,
          space,
          who,
          undefined,
          false,
          undefined,
          roster ? () => roster : undefined,
        ),
      )
    }),
    riding('ceiling', () => ceiling(ctx.env, space, roster)),
    riding('news', () => told(ctx.env, space)),
  ])).join('')
  // A call to say it came from, where there is one.
  let output = {
    ...(call ? { source: call } : {}),
    ...(out.value ? { value: out.value } : {}),
    ...(out.images?.length ? { images: out.images } : {}),
  }
  // An answer that is its value alone carries it once, as the value; the
  // text door words it (@yaks/tools `worded`), and the news is words of its
  // own beside it.
  let alone = !out.text && out.value != null
  let answer = {
    entity: { eid: '$said' },
    ...(alone ? {} : { content: { body: out.text + news } }),
    ...(Object.keys(output).length ? { output } : {}),
    ...(out.heard ? { heard: {} } : {}),
  }
  return alone && news
    ? [answer, { entity: { eid: '$said' }, content: { body: news.trim() } }]
    : [answer]
}

// The tools an Operator runs in the outlasting object rather than in its own
// Durable Object: a preview or a test run waits on other Workers long enough
// that a reset of the Operator's object would otherwise leave the call
// interrupted with no answer (T-8458).
let OPERATOR_OUTLASTS = new Set(['app_preview', 'app_test'])

/**
 * One of the platform's own tools, called: the tool, then what is unseen in
 * the space it worked in, as the connector runs it ({@link sugared}).
 */
export let running =
  (ctx: Ctx, t: Sugar) => (args: Record<string, unknown>, call?: Eid) => {
    let invocation = { ...ctx, ...(call ? { call } : {}) }
    let session = followsApp(t.name) ? ctx.mcpSession : undefined
    let remember = session
      ? (target: Target) => rememberApp(ctx.env, ctx.person, session, target)
      : undefined
    let operator = OPERATOR_OUTLASTS.has(t.name) ? ctx.operatorScope : undefined
    let objects = ctx.outlast || operator ? ctx.env.OUTLAST : undefined
    let delayed = objects && t.outlasts
    if (objects && delayed) {
      let { by, progress } = delayed
      let key = runOf(args, invocation, by?.map((k) => args[k]))
      return elapsed(
        'outlast_wait',
        () =>
          outlasted(
            objects,
            runKey(
              ctx.person,
              t.name,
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
              ...(ctx.receipt ? { receipt: ctx.receipt } : {}),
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
    }
    // A run in this Worker reports its stages the way an outlasting one's
    // Server-Timing does: a door that keeps no stopwatch of its own lends it
    // one, so a slow deploy's turn part says it was the compile or the upload,
    // and a slow answer that it was the news riding on it.
    let { staged } = ctx
    let own = call && staged && !ctx.clock ? clock() : undefined
    let timed = own ? { ...invocation, clock: own } : invocation
    let target: Omit<Target, 'at'> | undefined
    if (remember) {
      timed.activityApp = (app) => {
        target = { app: app.eid, space: app.space }
        ctx.activityApp?.(app)
      }
    }
    let ran = t.run(timed, args)
      .then(async (out) => {
        if (target) {
          await remember?.({
            ...target,
            at: ctx.env.CLOCK?.now() ?? Date.now(),
          })
        }
        return answered(timed, out, call, looks(t, args))
      })
    return own ? ran.finally(() => staged?.(call!, own.stages())) : ran
  }

/** Whether a call of `t` only looks: every call of a `readOnly` tool, and an
 * app_files call that writes nothing. A look-up's answer leaves the space's
 * news for a write, and reading that news costs a seat and a tracker read. */
export let looks = (t: Sugar, args: Record<string, unknown>) =>
  !!t.readOnly || t.name == 'app_files' && !writesFiles(fileOperation(args))

// What one of the platform's tools says about itself: the same for every
// caller of one deployment, so it is built once per tool per apex and not on
// every call — the Zod its input becomes was a tenth of what a call cost.
type Description = Omit<Tool, 'run' | 'recover'>
let described = new WeakMap<Sugar, Map<string, Description>>()
let said = (t: Sugar, env: Host): Description => {
  let by = described.get(t) ?? new Map<string, Description>()
  described.set(t, by)
  let at = apex(env)
  let hit = by.get(at)
  if (!hit) {
    by.set(
      at,
      hit = {
        name: t.name,
        title: t.title,
        ...t.step ? { step: t.step } : {},
        description: hosted(t.description, env),
        ...t.guessed ? { guessed: t.guessed } : {},
        inputSchema: inputOf(t.inputSchema, env) as Record<string, unknown>,
        // What it does, whole: the transport turns these four into the MCP
        // annotations (@yaks/mcp `annotated`), and a hint dropped here is a
        // tool the host mis-prompts about.
        ...(t.readOnly ? { readOnly: true } : {}),
        ...(t.destructive == null ? {} : { destructive: t.destructive }),
        ...(t.idempotent ? { idempotent: true } : {}),
        ...(t.openWorld ? { openWorld: true } : {}),
        // The transport adds the scopes its door asks for.
        ...t.security ? { security: t.security } : {},
        ...t.meta ? { meta: t.meta } : {},
      },
    )
  }
  return hit
}

/** One of the platform's own tools, as a graph `Tool`. The answer is the same
 * sentence it always was, worn as the one bundle that carries words. */
export let sugared = (ctx: Ctx, t: Sugar): Tool => ({
  ...said(t, ctx.env),
  // The runner hands a tool the call and the graph; what a platform verb reads
  // is its arguments, which the runner has already checked, and the call it is
  // answering.
  run: (call) => running(ctx, t)(argsOf(call), call.entity.eid),
  ...t.recover && {
    recover: async (call) => {
      let invocation = { ...ctx, call: call.entity.eid }
      let out = await t.recover!(invocation, argsOf(call))
      return out
        ? answered(invocation, out, call.entity.eid, looks(t, argsOf(call)))
        : []
    },
  },
})

/**
 * The platform's verbs, as a plugin on the caller's graph: the whole tool
 * table, for everybody, and for a newcomer only the ones that build
 * (newcomer.ts `confined`). It contributes no components — the words are the apps'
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
 * The post room's own verb, as a second plugin (letters.ts): `mail_list`. It
 * is apart from the table above because it answers the letters themselves as
 * bundles, where every other verb there answers words. Sending is @yaks/mail's
 * `mail_send`, among the package tools.
 */
export let post = (ctx: Ctx): Plugin => ({
  name: 'yak/mail',
  tools: letters(ctx),
})

// The caller's reach as one graph (@yaks/platform/store-composition). Each
// part is asked for when used: these modules load one another.
export let { named, searching, connected, renewing, reachWrite, reaching } =
  compositionOf<Ctx['env'], Ctx>({
    stores: () => ({
      trashed,
      read,
      watch,
      composed,
      located,
      vocabAt,
      routed: routedTo,
      written,
    }),
    words: () => ({ appVocab, platformVocab, directoryAdvice }),
    inReach: (ctx) => inReach(ctx),
    inAppRows: (ctx, args, write) => inAppRows(ctx, args, write),
    inSpace: (ctx, args, write, over) => inSpace(ctx, args, write, over),
    defaultSpace: (ctx) => defaultSpace(ctx),
    unavailable: (error) => unavailable(error),
    queried: (...args) => queried(...args),
    narrowed: (...args) => narrowed(...args),
    titling: (dir, person) => titling(dir, person),
    declarationsFor: (env, apps, person) => declarationsFor(env, apps, person),
    core: (...args) => attachmentCore(...args),
    plugins: (ctx) => [platform(ctx), post(ctx)],
    guide: () => ({ aim: AIM, undo: UNDO, narrow: NARROW }),
    page: (comp, env) => pageFor(comp, env),
  })
