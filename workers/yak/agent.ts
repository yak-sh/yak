import { applyOptions, namespaceViews } from '@yaks/graph'
import { reacquire, timedFor } from './tool.ts'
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
import type {
  ApplyOpts,
  Bundle,
  Eid,
  Graph,
  Plugin,
  Query,
  ReadTx,
  Reduced,
  Row,
  Storage,
  Tool,
  Tx,
} from '@yaks/graph'
import { addressing, bareHandles, fits } from '@yaks/graph/read'
import { aggregate } from '@yaks/graph/read'
import { argsOf } from '@yaks/graph/call'
import { minted } from '@yaks/graph/identity'
import { composed as perEntity } from '@yaks/graph/bundle'
import { counted } from '@yaks/graph/trash'
import { detached } from '@yaks/graph/storage'
import { Refused } from '@yaks/graph/errors'
import { conjoin, parse, stringify, whole } from '@yaks/query'
import { corrections, nearestFirst } from '@yaks/query/corrections'
import { addressed, wordish } from '@yaks/alias'
import { edges } from '@yaks/edge'
import { gathered } from '@yaks/blob'
import { writes } from '@yaks/member'
import { hexOf, SHORT } from '@yaks/id'
import { starting } from '@yaks/id/graph'
import { barred, openly } from './anon.ts'
import { confined } from './newcomer.ts'
import type { Search } from '@yaks/mcp'
import { answerWith } from '@yaks/tools/schema'
import {
  type KindDecl,
  type PropSchema,
  Unknown,
  type Vocab,
} from '@yaks/vocab'
import { clock } from '@yaks/workerd/timing'
import { letters } from './letters.ts'
import { packageTools } from './package-tools.ts'
import { connectorRows } from './connector-tools.ts'
import {
  at,
  composed,
  located,
  type Reach,
  read,
  trashed,
  vocabAt,
  writeSpace,
  written,
} from './reach.ts'
import { narrowed } from './lexicon.ts'
import { queried } from './page-graph.ts'
import { META_STORE, ranked, releaseOf } from './directory.ts'
import { declarationsFor } from './declaration.ts'
import { elapsed, routed } from '@yaks/workerd/hops'
import { sharing } from '@yaks/workerd/shared'
import { titling } from './session.ts'
import { type Ctx, type Out, type Tool as Sugar, TOOLS } from './tools.ts'
import { ceiling, news as told, serve } from './unseen.ts'
import { unseenBlock } from '@yaks/tracker/unseen'
import { appVocab, directoryAdvice, platformVocab } from './vocab.ts'
import { packagesOf } from '@yaks/platform/manifest-words'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { lined } from '@yaks/platform/page-wire'
import { scope, unasked } from '@yaks/platform/query-line'
import {
  QUERY_GUIDE,
  queryProperty,
  queryRefusal,
} from '@yaks/platform/query-refusal'
import { apex, type Host, hosted, url as hostUrl } from '@yaks/platform/host'
import { defaultSpace, inAppRows, inSpace, unavailable } from './tool.ts'
import { refuse } from '@yaks/tools/arguments'
import { inReach } from './declared.ts'
import { AIM, NARROW, pageFor, UNDO } from '../../plugins/yaks-app/guide.ts'
import { caught } from '@yaks/workerd/defects'
import { outlasted } from './outlast.ts'
import { runKey } from './outlast-home.ts'
import { followsApp, type Target } from '@yaks/feedback/session'
import { rememberApp } from './stream.ts'
import { attachmentCore } from './attachment-core.ts'
import { manifest, VOCABS } from '@yaks/platform/manifest'
import { r2RawObjects } from '@yaks/platform/bucket'
import { drafting, draftsOf, guessed } from '@yaks/platform/written'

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
    let delayed = objects && t.outlasts?.(args, invocation)
    if (objects && delayed) {
      let { key, patience, progress } = delayed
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
              ...(patience == null ? {} : { patience }),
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

/** Whether a call of `t` only looks: every call of a `readOnly` tool, and
 * those its `looksUp` names. */
export let looks = (t: Sugar, args: Record<string, unknown>) =>
  !!t.readOnly || !!t.looksUp?.(args)

// What the transport says about a tool beside its schemas: what it declares
// about signing in where that is not the door's own (preauth.ts NOAUTH — every
// other tool takes the door's, stamped by @yaks/mcp from `Options.security`).
// The platform draws no page of its own; an app's view is named by the command
// that has one (declared.ts), never by a tool on this list.
let metaOf = (t: Sugar): Pick<Tool, 'meta'> =>
  t.security || t.meta
    ? { meta: { ...t.meta, ...t.security && { securitySchemes: t.security } } }
    : {}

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
        inputSchema: inputOf(t.input, env) as Record<string, unknown>,
        // What it does, carried whole — the transport turns these four into
        // the MCP annotations (@yaks/mcp `annotated`), and a hint dropped here
        // is a tool the host mis-prompts about.
        ...(t.readOnly ? { readOnly: true } : {}),
        ...(t.destructive == null ? {} : { destructive: t.destructive }),
        ...(t.idempotent ? { idempotent: true } : {}),
        ...(t.openWorld ? { openWorld: true } : {}),
        // The page a host renders this answer in (MCP Apps): the tool names
        // it, the transport hands it over verbatim, and a host without views
        // ignores it.
        ...metaOf(t),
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

/**
 * One app, named: `recipes`, or `space/app` where a slug means two things.
 *
 * Naming is also what reaches the platform's own store, which is in nobody's
 * ordinary reach on purpose (directory.ts `spaces`, apps.ts `kernels`) — its
 * owner's door to it is this tier, and this is how they open it. The same
 * door is how the platform's admin reaches any app's rows: named by space and
 * app, they stand there as its owner (tool.ts `roleIn`).
 */
export let named = async (
  ctx: Ctx,
  said: string,
  write = false,
  reach?: Reach[],
): Promise<Reach> => {
  if (ctx.contentApp) {
    let [target] = (reach ?? await inReach(ctx)).filter(({ space, app }) =>
      app.eid == ctx.contentApp &&
      [app.eid, app.slug, `${space.slug}/${app.slug}`].includes(said)
    )
    if (!target) {
      throw refuse('access', 'This conversation only reaches its app.')
    }
    return target
  }
  // A named app in the composed reach needs the caller's standing. The
  // anonymous door resolves the app from the call itself (anon.ts `opened`).
  if (!ctx.person) {
    throw refuse(
      'access',
      `signed out, a read cannot name an app on the query line (.in=${said}) ` +
        '— name space and app on the call itself',
    )
  }
  let [one, two] = said.split('/')
  if (!two) {
    let found = (reach ?? await inReach(ctx)).filter((r) =>
      r.app.slug == one || r.app.eid == one
    )
    if (found.length == 1 && !write) return found[0]
    if (found.some((r) => r.who.guest)) {
      if (found.length > 1) {
        throw refuse(
          'arguments',
          `${one} is in ${
            found.map((r) => r.space.slug).join(' and ')
          } — say which space`,
        )
      }
      let [{ space, app }] = found
      return inAppRows(ctx, { space: space.slug, app: app.slug }, write)
    }
  }
  let args = two ? { space: one, app: two } : { app: one }
  return inAppRows(ctx, args, write)
}

// The identity operand list, wherever it appears on a line: `.entity.eid=a,b` — which
// is what the page's `id=` becomes (@yaks/platform/page-wire `lined`) — names a set rather than
// comparing a property, so its operands are ids and a word among them may be a
// name (T-34390, @yaks/alias). `.entity.eid!=` and the rest are untouched: this is the
// one operator whose right-hand side is an identity.
let IDS = /(^|&)(\.entity\.eid=)([^&]*)/g

// Replace each name in the line with the entity it names. A line without
// identity operands needs no lookup. A retired UUID can itself be a name.
let byName = async (
  tx: Pick<ReadTx, 'get'>,
  line: string,
): Promise<string> => {
  let said = [...line.matchAll(IDS)]
    .flatMap((m) => m[3].split(',')).filter(wordish)
  if (!said.length) return line
  let at = await addressed(tx, said)
  if (!at.size) return line
  return line.replaceAll(
    IDS,
    (_, pre, key, vals) =>
      `${pre}${key}${
        String(vals).split(',').map((v) => at.get(v) ?? v).join(',')
      }`,
  )
}

// The ids a caller passed → the eids they name, across the reach: a name
// (@yaks/alias), and a short handle (`#3b5bc70420`, @yaks/id `short`), which
// is how every entity no store has numbered shows, so it is what a caller
// copies out of an answer to read again. Each store resolves its own handles;
// the reach asks every store for the eids the handle starts, as @yaks/id's
// plugin asks one. A handle several eids start with is refused naming a few,
// unless `loose`, which leaves it out as `Graph.named` does.
let reached = async (
  tx: ReadTx,
  vocab: Vocab,
  ids: string[],
  loose = false,
): Promise<Map<string, Eid>> => {
  let at = await addressed(tx, ids)
  let handles = [...new Set(ids)].filter((id) => !at.has(id) && SHORT.test(id))
  let starts = await Promise.all(
    handles.map((id) => starting(tx, hexOf(id))),
  )
  handles.forEach((id, i) => {
    let eids = starts[i]
    if (eids.length == 1) at.set(id, eids[0])
    else if (eids.length && !loose) throw refuse('arguments', fits(id, eids))
  })
  for (
    let [id, eid] of await bareHandles(
      tx,
      vocab,
      ids.filter((id) => !at.has(id)),
    )
  ) {
    if (typeof eid == 'string') at.set(id, eid)
    else if (!loose) throw refuse('arguments', fits(id, eid))
  }
  return at
}

// A composition is not a database: these are the members of `Graph` that only
// mean something to an adapter that owns bytes, and nothing calls them here.
let nope = (what: string) => (): never => {
  throw new Error(`the reach is composed, not stored — no ${what}`)
}

// A reduction comes back from the reach already reduced: a store's `/query`
// door, or the composing read's own `.count`, answers `{count: n}`. `rows` is
// what a reduction is made from (@yaks/graph `reduced` reads them), so the
// value goes back as the rows that make it, and `graph_query` answers a count
// the same way whichever graph is behind it.
let unreduced = (value: Reduced): Row[] =>
  'count' in value
    ? [{ n: value.count }]
    : 'tally' in value
    ? Object.entries(value.tally).map(([v, n]) => ({ value: v, n }))
    : value.distinct.map((v) => ({ value: v }))

// Check the draft selected for this editor only after a live query refuses it.
let draftWord = async (ctx: Ctx, target: Reach, word: string) => {
  let { app, who } = target
  let draft = await guessed(ctx.dir, app, await draftsOf(ctx.dir, app), who)
  if (!draft) return
  let { files, root, view } = await drafting(
    r2RawObjects(ctx.env.BLOBS),
    ctx.dir,
    app,
    draft,
  )
  let path = VOCABS.find((name) => Object.hasOwn(files, name))
  if (!path) return
  let targetArgs = { app: at(target), draft: draft.eid }
  let inspect = refusalWords(
    'Read the draft with ',
    commandRef('app_files', {
      ...targetArgs,
      op: 'read',
      path,
    }),
    '.',
  )
  let source = await view.open(`${root}/${path}`)
  if (!source || source.size > 1_048_576) {
    return refusalWords(
      `.${word} is missing from the live vocabulary. `,
      inspect,
    )
  }
  let bytes = await gathered({ stream: await source.read(), size: source.size })
  try {
    let doc = manifest(new TextDecoder().decode(bytes), path)
    let def = Object.hasOwn(doc.$defs ?? {}, word)
      ? doc.$defs?.[word]
      : undefined
    if (
      def && def.tool !== true && def.lens !== true && def.effect !== true &&
        def.rule !== true ||
      Object.hasOwn(doc.kinds ?? {}, word)
    ) {
      return refusalWords(
        `.${word} is declared in the draft's ${path}. Release it with `,
        commandRef('app_deploy', targetArgs),
        ', then retry the query.',
      )
    }
  } catch (error) {
    if (!(error instanceof CallError)) throw error
    return refusalWords(`The draft's ${path} could not be parsed. `, inspect)
  }
  return refusalWords(`.${word} is missing from the draft's ${path}. `, inspect)
}

// The one read `graph_show` makes, and the only reason this Graph carries a
// storage at all: these eids, whole, out of every store that holds a piece of
// one (@yaks/reach `composed`).
let held = (
  ctx: Ctx,
  reach: Reach[],
  fresh: <T>(run: () => Promise<T>) => Promise<T> = (run) => run(),
): Storage => {
  let self: Storage
  // The reach's answer to a line, and whether the line asked for a reduction.
  // A tree is the graph's own read (a reference looked up by title, a tool's
  // query), already in the store's grammar, so it is written as text and not
  // translated again.
  let asked = async (q: Query) => {
    let { said, line } = scope(stringify(q))
    let matches = said
      ? reach.filter((r) =>
        said == `${r.space.slug}/${r.app.slug}` ||
        !said.includes('/') && said == r.app.slug
      )
      : []
    let known = matches.length == 1 ? matches[0] : undefined
    let where = said ? [known || await named(ctx, said)] : reach
    if (said && !line) throw refuse('arguments', unasked(said))
    // An agent's grammar is the page's (guide.md): `id=`, `limit=` and `after=`
    // where the store writes `.entity.eid=`, `.limit=` and `.after=`, and a value
    // written as it reads rather than as a store would parse it. One
    // translation for every door a person's own line arrives at (@yaks/platform/page-wire).
    let at = where.length == 1 ? where[0] : undefined
    let asked = typeof q == 'string' ? lined(line) : line
    // A scoped lookup of full eids alone is answered locally by the Store's
    // query reader, which resolves aliases with its own rows. Pre-resolving
    // here would read the directory's filters and potentially send a second
    // Store request before the lookup. Keep pre-resolution for compound
    // queries, which can be composed across homes of borrowed components.
    let id = '.entity.eid='
    let exact = asked.startsWith(id) &&
      asked.slice(id.length).split(',').every(minted)
    let one = said && at && at.app.store != META_STORE && exact
      ? asked
      : await byName(
        said && at
          ? {
            get: (eids, comps) =>
              composed(ctx.env, [at], eids, {
                want: comps ? new Set(comps) : null,
              }),
          }
          : self,
        asked,
      )
    if (at) ctx.activityApp?.(at.app)
    try {
      let answer = at
        ? await queried(
          ctx.env,
          at.space,
          at.app,
          at.who,
          one,
          false,
          at.headers,
        )
        : await read(ctx.env, where, whole(one))
      return { answer, reduced: !!aggregate(parse(one)) }
    } catch (thrown) {
      let location = at && `${at.space.slug}/${at.app.slug}`
      let vocabulary: Promise<Vocab> | undefined
      let vocabOf = () =>
        vocabulary ??= location == META_STORE
          ? Promise.resolve(platformVocab())
          : spoken(ctx, where)
      // The store's forms for a property named alone, nearest the query
      // first: the line as the caller wrote it is only seen on this side.
      let alone = thrown instanceof Error && thrown.name == 'Unknown' &&
          'prop' in thrown && typeof thrown.prop == 'string' &&
          thrown.message.startsWith(`.${thrown.prop} is a property,`)
        ? thrown.prop
        : undefined
      let e = alone
        ? new Unknown(
          alone,
          nearestFirst(await vocabOf(), one, (thrown as Error).message),
        )
        : thrown
      let hint = await queryRefusal(e, one, location)
      let word = e instanceof Error && e.name == 'Unknown' &&
        /^unknown prop: \.(\w+)(?= |$)/.exec(e.message)?.[1]
      let elsewhere = !hint && word && location != META_STORE &&
        directoryAdvice(word)
      if (elsewhere) {
        throw new CallError('Unknown', `unknown prop: .${word}`, elsewhere)
      }
      if (!hint && word) {
        let drafts = where.filter(({ app, who }) =>
          !app.version && !who.guest && writes(who.role)
        )
        if (drafts.length == 1) {
          let detail = await draftWord(ctx, drafts[0], word).catch((error) => {
            caught(error, { request: 'read draft vocabulary' })
          })
          if (detail) {
            throw new CallError(
              'Unknown',
              'The app has no deployed vocabulary for this query.',
              detail,
            )
          }
        }
        if (drafts.length > 1) {
          throw new CallError(
            'Unknown',
            'The query word is absent from live vocabulary.',
            `If .${word} is in a draft, pass its app as "space/app" to check the draft vocabulary.`,
          )
        }
      }
      if (
        hint?.corrections !== false && e instanceof Error &&
        e.name == 'Unknown' && 'prop' in e
      ) {
        let path = e.prop
        if (
          typeof path == 'string' &&
          (!hint && (at || path.includes('.')) ||
            at && e.message.startsWith(`.${path} is a property,`))
        ) {
          let vocab = await vocabOf()
          let property = queryProperty(vocab, path, one, location)
          let message = hint?.detail ??
            (property
              ? refusalWords(
                `unknown property: ${path} — `,
                property.detail ?? property.message,
              )
              : 'commands' in e && Array.isArray(e.commands)
              ? { text: e.message, commands: e.commands }
              : e.message)
          let fixes = corrections(vocab, one, property?.from ?? path, property)
          if (fixes.length && (!hint || fixes.length <= 3)) {
            let lines = fixes.slice(0, 3).map((q) =>
              JSON.stringify(
                said ? conjoin(q, `.in=${said}`) : q,
              )
            )
            throw new CallError(
              e.name,
              message,
              `Try q: ${lines.join(' or ')}.`,
            )
          }
          if (!hint && path.includes('.')) {
            let component = path.split('.')[0]
            let app = said ?? location
            throw new CallError(
              e.name,
              message,
              refusalWords(
                'List the declared properties with ',
                commandRef('graph_schema', { component, ...(app && { app }) }),
                ', then use one of those property names in the original query.',
              ),
            )
          }
        }
      }
      if (hint) {
        throw refuse(hint.code ?? 'arguments', hint.detail)
      }
      throw e
    }
  }
  let rows = async (q: Query): Promise<Row[]> => {
    let { answer, reduced } = await fresh(() => asked(q))
    return reduced ? unreduced(answer as Reduced) : answer as Row[]
  }
  // A reduction has no members to list, so a read of one lists none, as a
  // store's own read of it does.
  let bundles = async (q: Query): Promise<Bundle[]> => {
    let { answer, reduced } = await fresh(() => asked(q))
    return reduced ? [] : answer as Bundle[]
  }
  let tx: Tx = {
    read: bundles,
    get: (eids, comps) =>
      fresh(() =>
        composed(ctx.env, reach, eids, {
          want: comps ? new Set(comps) : null,
        })
      ) as unknown as Promise<Bundle[]>,
    patch: nope('transaction'),
    remove: nope('transaction'),
    revive: nope('transaction'),
  }
  self = {
    // Each store is asked its own line, so a batch is joined here.
    apart: true,
    trash: (eids, page) => fresh(() => trashed(ctx.env, reach, eids, page)),
    install: () => {},
    read: bundles,
    rows,
    get: tx.get,
    tx: (body) => body(tx) as never,
  }
  return self
}

// Every reachable app's `vocab.json`, merged over the core documents. First
// declaration wins, which is where a word lives (T-32728): two apps in two
// spaces may each home one word, and then one name means two things (reach.ts
// `apartIn`), and the first declarer is the word here, the same rule the
// space's own union loads by. The platform declares first: an app that held a
// word before the platform said it keeps it in its own store (vocab.ts
// `beneath`), and here the word is the platform's. Each store still decides
// what it takes: a write routes each component to the store that declares it
// (@yaks/reach `written`).
let spokenBy = new WeakMap<Ctx['env']['BLOBS'], Map<string, Vocab>>()
let spoken = (ctx: Ctx, reach: Reach[]): Promise<Vocab> => {
  let apps = ranked(reach, (r) => r.app).filter((r) =>
    r.app.store != META_STORE
  )
  let key = JSON.stringify(apps.map(({ app, space }) => [
    space.store,
    app.store,
    app.source,
    releaseOf(app),
  ]))
  let bucket = ctx.env.BLOBS
  let kept = spokenBy.get(bucket)
  if (!kept) spokenBy.set(bucket, kept = new Map())
  return sharing(kept, key, () => speaking(ctx, apps), 32)
}

let speaking = async (ctx: Ctx, apps: Reach[]): Promise<Vocab> => {
  // Each store's words as the document it keeps, read once per request
  // (reach.ts `vocabAt`): the roster already asked for them (standing.ts
  // `kindsOf`).
  // The directory's vocabulary belongs to the directory, not an app's
  // declaration; the store applies its own vocabulary to the query.
  await declarationsFor(ctx.env, apps, ctx.person || undefined)
  let said = await Promise.all(
    apps.map((r) => vocabAt(ctx.env, r.space, r.app)),
  )
  let defs: Record<string, PropSchema> = {}
  let kinds: Record<string, KindDecl> = {}
  let core = appVocab()
  for (let one of said) {
    for (let [name, schema] of Object.entries(one.$defs ?? {})) {
      if (!defs[name] && !core.def(name)) defs[name] = schema
    }
    // The kinds an app names, which the roster lists to the agent (standing.ts
    // `kindsOf`), are words of the reach too.
    for (let [name, kind] of Object.entries(one.kinds ?? {})) {
      if (!kinds[name] && !core.kind(name)) kinds[name] = kind
    }
  }
  // And the words their `"platform"` dependencies lend (vocab.ts `lent`),
  // beneath every app's own.
  let packages = [...new Set(said.flatMap(packagesOf))].sort()
  return appVocab({
    $defs: defs,
    ...Object.keys(kinds).length ? { kinds } : {},
    ...packages.length ? { packages } : {},
  })
}

// The batch as applied, as `graph_apply` promises it: one bundle per entity,
// each minted under an alias carrying the name the batch called it by — which
// is how a caller matches the id it just minted to the word it asked for.
//
// Each store composed its own answer (@yaks/graph `composed`), and an entity
// spanning apps was answered once per store it landed in (@yaks/reach `written`);
// composing the parts is what makes that one entity again. The alias is put on
// after, because this door minted the aliases itself before the batch was
// split, so no store ever saw one.
let aliased = (
  out: { bundles: Bundle[]; aliases: Record<string, string> },
): Bundle[] => {
  let named = new Map(
    Object.entries(out.aliases).map(([alias, eid]) => [eid, alias]),
  )
  return perEntity(out.bundles).map((b) =>
    named.has(b.entity.eid) ? { $alias: named.get(b.entity.eid), ...b } : b
  )
}

// Which app a write goes in, when nothing else can say. A word's HOME decides
// most of it (@yaks/reach `routed`) — the app that declared the component owns
// the write, and a shared word rides with the app's own words beside it — but
// a brand-new entity wearing nothing but shared words has no home to go to,
// and then somebody has to name one.
//
// It is said on the bundle, `$app`, beside the other `$` words the wire
// already carries, rather than as an argument to the tool: which store a
// component lives in is a fact about the entity, which is what a read answers
// in `_stores`. One batch names one app, because one batch is one write.
//
// `$actor` comes off here too. @yaks/api signs every batch with the identity
// the door authenticated, which is how a graph in this process learns who
// wrote — but a write across the hop says it the way the stores already
// listen for it, as the vouch on the request (session.ts `titling`), and a
// store handed a component it never planted refuses the batch.
let aimed = async (ctx: Ctx, reach: Reach[], batch: Bundle[]) => {
  let slugs = new Set<string>()
  let space: string | undefined
  let said = batch.map((e) => {
    let { $app: at, $actor: _, [writeSpace]: scoped, ...rest } = e as
      & Record<string, unknown>
      & { [writeSpace]?: string }
    space ??= scoped
    if (typeof at == 'string' && at) slugs.add(at)
    return rest as Bundle
  })
  if (slugs.size > 1) {
    throw refuse(
      'arguments',
      `$app names ${[...slugs].join(' and ')} — one batch goes in one app`,
    )
  }
  let [slug] = [...slugs]
  return {
    batch: said,
    space,
    where: slug ? await named(ctx, slug, true, reach) : undefined,
  }
}

/**
 * A row as this platform answers it, and the output schema every tool here
 * whose answer is entities is listed with: the generic bundle, and the two
 * words a row says about itself beside its components. `kind` is what the
 * entity is, on every row a store or the composing read answers (graph.ts
 * `#kind`, @yaks/reach `composed`); `space` is the space a row answers for where
 * two spaces mean two things by one word (T-32728). Both are documented on the
 * rows graph_query answers (public/docs/querying.md, entities.md). The
 * directory also stores `space` as a component, so that name can carry the
 * ordinary component object or its cleared value too.
 */
export let ROWS = answerWith({
  kind: { type: 'string' },
  space: { type: ['string', 'object', 'null'] },
})

/** Ranked search over everything in reach, as the package's `search` seam:
 * of the stores in reach, only those whose lexicon admits the words
 * (lexicon.ts). */
export let searching =
  (ctx: Ctx, reach: Reach[]): Search => async (words, opts) => {
    let q = `${encodeURIComponent(words)}&limit=${opts?.limit ?? 20}`
    let some = await narrowed(ctx.env, reach, words)
    if (!some.length) return []
    let hits = await read(ctx.env, some, whole(lined(q)))
    return Array.isArray(hits) ? hits as Bundle[] : []
  }

// An explicitly aimed write can use declarations and rows from its own
// space, including another app there that owns a borrowed component. No
// component from a different space can supply the text this write guards.
let inWriteSpace = (reach: Reach[], target: Reach): {
  scope: Reach[]
  one: Reach
} => {
  let scope = reach.filter((r) => r.space.eid == target.space.eid)
  let one = scope.find((r) => r.app.eid == target.app.eid) ?? target
  if (!scope.includes(one)) scope.push(one)
  return { scope, one }
}

/**
 * What the connector lists for a signed-in caller, as @yaks/mcp `listing`
 * options over their reach: the generic tier with each component's guide
 * page, the way back from a delete and the `.in=` clause, and the platform's
 * verbs on the graph. The connector's door and the Operator list the same.
 */
export let connected = (ctx: Ctx, reach: Reach[], graph: Graph) => ({
  graph,
  core: attachmentCore(
    ctx,
    {
      vocab: graph.vocab,
      search: searching(ctx, reach),
      guide: (comp) => pageFor(comp, ctx.env),
      aim: AIM,
      undo: UNDO,
      narrow: NARROW,
      queryGuide: hostUrl(ctx.env, QUERY_GUIDE),
    },
    async (slug) =>
      reach.find((r) =>
        r.who.guest && (r.space.slug == slug || r.space.eid == slug)
      )?.space ??
        (await inSpace(ctx, { space: slug }, false, true)).space,
    (space) => spoken(ctx, reach.filter((r) => r.space.eid == space)),
    async (app) => {
      let target = await named(ctx, app, false, reach)
      return app == META_STORE ? platformVocab() : spoken(ctx, [target])
    },
    async (host, app) => {
      let target = await named(ctx, app, true, reach)
      let { scope } = inWriteSpace(reach, target)
      let fresh = renewing(ctx, scope, async () => {
        let now = await inReach(ctx)
        let selected = await named(ctx, app, true, now)
        return inWriteSpace(now, selected).scope
      })
      let storage = held(ctx, scope, fresh)
      return {
        ...host,
        get: storage.get,
        address: (ids) => reached(detached(storage), host.vocab, ids),
      }
    },
  ),
  search: searching(ctx, reach),
  // Where a component is documented at length, so graph_schema hands over the
  // page beside the properties (guide.ts `pageFor`).
  guide: (comp: string) => pageFor(comp, ctx.env),
  // The way back out of a delete here, which the generic tier could not know:
  // a store is not a place a mistake is final (recover.ts, T-34509).
  undo: UNDO,
  // How a read narrows to one app, which the query grammar cannot say: `.in=`
  // is the platform's clause (`scope`). Signed out there is no reach to
  // narrow, so the anonymous server (mcp.ts) says nothing of it.
  narrow: NARROW,
})

/**
 * A Store refuses a call whose directory revision a later directory write
 * superseded, before it does anything with it, so the caller is asked again
 * from a fresh view of its reach: standing is read anew, never carried over.
 * A batch that may have committed in some of its stores is not asked again.
 */
export let renewing =
  (ctx: Ctx, reach: Reach[], again = () => inReach(ctx)) =>
  async <T>(run: () => Promise<T>): Promise<T> => {
    for (let attempt = 0;; attempt++) {
      try {
        return await run()
      } catch (e) {
        if (
          !ctx.reopen || attempt >= 2 || !unavailable(e) ||
          (e as { partial?: boolean }).partial
        ) throw e
        ctx.dir = ctx.reopen()
        let now = await elapsed('renew_wait', again, 'reach')
        reach.splice(0, reach.length, ...now)
      }
    }
  }

/**
 * A batch written across the caller's reach (reach.ts `written`): aimed at the
 * app its `$app` names, kept to a space the caller chose, and each component
 * routed to its word's home. `headers` ride beside the caller's own, such as
 * the write's idempotency key. Answers the bundles applied, each minted alias
 * said on its bundle.
 */
export let reachWrite = async (
  ctx: Ctx,
  reach: Reach[],
  bundles: Bundle[],
  check = false,
  headers: Record<string, string> = {},
  unread?: (rows: number) => void,
) => {
  let asked = (Array.isArray(bundles) ? bundles : [bundles]) as Bundle[]
  let { batch, space, where } = await aimed(ctx, reach, asked)
  let { scope, one } = where ? inWriteSpace(reach, where) : {
    scope: space ? reach.filter((r) => r.space.eid == space) : reach,
    one: undefined,
  }
  let out = await written(
    ctx.env,
    scope,
    one,
    batch,
    { ...await titling(ctx.dir, ctx.person), ...headers },
    check,
    async () => (await defaultSpace(ctx))?.slug,
  )
  if (ctx.activityApp) {
    let places = new Set(out.where.split(' and '))
    for (let target of scope) {
      if (places.has(at(target))) ctx.activityApp(target.app)
    }
  }
  if (out.unread) unread?.(out.unread)
  return aliased(out)
}

/**
 * The caller's reach as one graph: every app they can read, asked together and
 * answered as one bundle per entity, with the platform's tools on it.
 *
 * A write routes each component to the app that declares it (reach.ts
 * `written`), which is what an entity spanning apps means — so `graph_apply`
 * needs no app named and never had one to name here.
 */
export let reaching = async (
  ctx: Ctx,
  reach: Reach[],
): Promise<Graph> => {
  let vocab = await spoken(ctx, reach)
  let fresh = renewing(ctx, reach)
  let storage = held(ctx, reach, fresh)
  // The post room is a person's own mailbox work (letters.ts), and it is
  // listed for everybody: a caller who has not signed in has no letters to
  // list, and hears that as the sign-in challenge rather than as a tool that
  // is not there. One roster, one order, whoever is asking (`platform`,
  // T-34541).
  let plugins = [platform(ctx), post(ctx), edges(vocab)]
  let writing = (bundles: Bundle[], opts?: ApplyOpts, admission = false) => {
    applyOptions(opts, admission)
    return fresh(() => writes(bundles, opts))
  }
  let writes = async (bundles: Bundle[], opts?: ApplyOpts) => {
    let unread = 0
    let out = await reachWrite(
      ctx,
      reach,
      bundles,
      opts?.check === true,
      {},
      (rows) => unread = rows,
    )
    return counted(out, unread)
  }
  let self: Graph = {
    vocab,
    in: (ns, reader) => views(ns, reader),
    extend: () => false,
    worn: () => false,
    revision: (comp) => storage.revision?.(comp),
    storage,
    outside: detached(storage),
    plugins,
    use: (p) => (plugins.push(p), self),
    install: () => {},
    rewrites: () => false,
    scope: (opts = {}) => opts,
    // Each reached store owns its answer hooks; this composition addresses
    // queries but does not reinterpret bundles already answered by a store.
    ask: (q) => addressing(vocab)(q, self.address),
    answer: (bundles) => bundles,
    view: () => null,
    read: (q) => storage.read(q),
    rows: (q) => storage.rows(q),
    get: (eids, comps) => {
      if (!ctx.activityApp) return storage.get(eids, comps)
      return fresh(async () => {
        let { bundles, sources } = await located(ctx.env, reach, eids, {
          want: comps ? new Set(comps) : null,
        })
        for (let target of reach) {
          if (sources.has(at(target))) ctx.activityApp?.(target.app)
        }
        return bundles
      })
    },
    // A name or a short handle where an eid goes (`reached`). Both are reads,
    // so they work here as they do inside a store: `get` and `read` fan across
    // the reach, and whichever store this caller can see that holds it answers.
    address: (ids) => reached(detached(storage), vocab, ids),
    named: (ids) => reached(detached(storage), vocab, ids, true),
    // Each reached store keeps its prose as it composes it to.
    prose: (texts) => texts,
    apply: writing,
    admit: (bundles, opts) => writing(bundles, { ...opts, check: true }, true),
    // Each reached store books its own bookkeeping; none is this one's.
    book: () => {
      throw new Refused('a reach holds no bookkeeping of its own to book')
    },
  }
  let views = namespaceViews(self)
  return self
}
