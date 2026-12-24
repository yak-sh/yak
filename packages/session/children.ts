import { line, sub } from '@yaks/query'
import { derivedEid } from '@yaks/graph/identity'
import { GRADES } from '@yaks/model/route'
import { appendEntry } from './append.ts'
import { workedOn } from './lease.ts'
// Delegation is transcript structure, not a process handle. A spawned session
// names its parent and originating call; a fork additionally names a prefix.
// Submission is serialized per graph (across parents and tool tables). The
// durable queue order and fork prefix commit with the child. Replays find
// that same child; preparation is deferred until the runner admits it
// (./run.ts).
import { aside, dispatchStatus, holders, tail } from './admission.ts'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { link } from '@yaks/edge'
import { human, parse } from '@yaks/id'
import { shown } from '@yaks/tools/readable'
import { done, statusComps, statusOf as taskStatus } from '@yaks/task'
import {
  type Tool,
  type ToolContext,
  ToolError,
  transcript,
  wordsOf,
} from './react.ts'
import { endOf, entryStatus, newestOf, openOf, usingOf } from './reach.ts'
import { live, newestAsk, seqOf, textOf, usingBefore } from './state.ts'
import { type Clock, system } from '@yaks/fp'
import { changes } from './wait.ts'
import { calledIn, childNotice, overheard } from './child-notice.ts'
import { askedFor, steered } from './answer.ts'
import { coldFork, forkMark, forkRequest } from './fork.ts'
import { contextTools } from './context-management.ts'
import { sessionFor, speaking } from './who.ts'
import { planWaits, unwait } from './plan-wait.ts'
import { spendAlerts, spendSaid } from './spend-alert.ts'
import { outside } from './providers.ts'
import { taking } from './takeover.ts'
import { adding, briefing, briefTask, holding, others } from './opening.ts'
import { CLAIM } from './comp.ts'
import { workingChildren } from './working.ts'

export type ChildLimits = {
  /** Defaults for user-created tasks, resolved before durable queue admission. */
  taskDefaults?: (parent: Eid, child: Eid) => Promise<Record<string, unknown>>
  maxChildren?: number
  maxSessions?: number
  /** Whether spawn and fork take `alert` and `limit` (default yes, where the
   * graph keeps spend alerts). A host whose people never see dollars says no. */
  spendAlerts?: boolean
  /** Fork the current request with a harness-written instruction. */
  forkLatest?: boolean
  /** Return a historical recap for a cold fork, scoped to its request. */
  forkRecap?: (
    request: Bundle,
    visible: ReadonlySet<Eid>,
  ) => Promise<string | undefined>
  /** What a task made from a helper's words carries beside them, such as whose
   * it is, given the session that sent them. */
  briefTask?: (
    parent: Eid,
  ) => Omit<Bundle, 'entity'> | Promise<Omit<Bundle, 'entity'>>
  /** The graph as the session `parent` may read it, where that is less than
   * the whole: a task it names, and all its helper opens on, is read there. */
  sight?: (parent: Eid) => Graph | Promise<Graph>
  /** Application-owned optional spawn parameters and preparation, applied when
   * the child is admitted. */
  childProperties?: Record<string, unknown>
  prepareChild?: (
    input: { parent: Eid; child: Eid; args: Record<string, unknown> },
  ) => Promise<Omit<Bundle, 'entity'>>
  /** The clock a wait keeps time by (default the system's). */
  clock?: Clock
  /** The model a child asks (`using{provider, model, effort}`, each by eid
   * or by name), given the one it would take: its parent's in force, with the
   * model and effort its spawn named. Without this, that one. */
  using?: (using: Comp, parent: Comp) => Comp | Promise<Comp>
}
let locks = new WeakMap<Graph, Promise<unknown>>()
let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let row = async (g: Graph, eid: Eid, comps?: string[]) =>
  (await g.get([eid], comps))[0]
let spawnedOf = async (g: Graph, session: Eid) =>
  comp(await row(g, session, ['spawned']), 'spawned')

/** The session that directly started this helper or fork. */
export let parentOf = async (
  g: Graph,
  session: Eid,
): Promise<Eid | undefined> => {
  let parent = (await spawnedOf(g, session))?.parent
  return typeof parent == 'string' ? parent : undefined
}

// Waiting needs only the child's place, not its computed transcript status/cost.
export let childPlace = async (
  g: Graph,
  eid: Eid,
): Promise<Bundle | undefined> =>
  (await g.get(
    [eid],
    ['dispatch', 'admitted', 'waiting'].filter((name) => g.vocab.comp(name)),
  ))[0]

/** The task `id` names as `g` reads it, refused where it names none. */
export let taskRow = async (
  g: Graph,
  id: string,
  comps?: string[],
): Promise<Bundle> => {
  let at = (await g.address([id])).get(id) ?? id
  let b = await row(g, at, comps)
  if (!b && parse(id)) [b] = await g.read(line`.task .entity.eid=${id} *`)
  if (!b?.task) throw new ToolError('task', `not a task: ${id}`)
  return b
}

/** The child a call starts ({@link spawnChild}'s `source`): the same each
 * time it is asked, so a replay finds it, and so does a caller that names
 * its own sources. */
export let childOf = (call: Eid): Eid => derivedEid(`child:${call}`)

/** The helpers `session` started that are still working, newest first, at
 * most `most`, with their titles. A helper working holds a place in the pool,
 * and one with none (a chat, a run on another machine) reports passively and
 * is `completed` once it has: both are few, so only their status is computed,
 * never that of every helper the session ever started. `pool` is the store the
 * places are read in, where `g` is one reader's sight of it: the helpers
 * answered are always read through `g`. */
export let helping = async (
  g: Pick<Graph, 'read' | 'vocab'>,
  session: Eid,
  most: number,
  pool: Pick<Graph, 'read' | 'vocab'> = g,
): Promise<Bundle[]> => {
  let [held, open] = await Promise.all([
    holders(pool),
    pool.vocab.comp('completed')
      ? pool.read(line`.spawned.notice=true&!completed&.fields=entity.eid`)
      : [],
  ])
  let ids = [...new Set([...held, ...open].map((b) => b.entity.eid))]
  return ids.length
    ? await g.read(
      line`.entity.eid=${ids}&.spawned.parent=${session}&.session.status=pending,running,queued&.fields=doc.title&.order=-created.at&.limit=${most}`,
    )
    : []
}

// How many sessions the cap counts: their number, never their rows.
let running = async (g: Graph): Promise<number> =>
  Number((await g.rows(line`${sub(live)} .count`))[0]?.n ?? 0)

/** The admission path the harness calls, shared by root starts and delegated
 * starts. */
export let admit = <T>(
  g: Graph,
  parent: Eid | undefined,
  limits: ChildLimits,
  create: () => Promise<T>,
): Promise<T> => {
  let go = (locks.get(g) ?? Promise.resolve()).catch(() => {}).then(
    async () => {
      let maxChildren = limits.maxChildren ?? 32
      let maxSessions = limits.maxSessions ?? 64
      for (let n of [maxChildren, maxSessions]) {
        if (!Number.isInteger(n) || n < 0) {
          throw new Error('invalid session cap')
        }
      }
      if (!parent && await running(g) >= maxSessions) {
        throw new ToolError(
          'session_cap',
          `live session cap (${maxSessions}) reached`,
        )
      }
      return await create()
    },
  )
  locks.set(g, go)
  return go
}

// A tool's caller, with the transcript it came from read.
type Caller = Omit<ToolContext, 'entries'> & { entries: Bundle[] }
let caller = (ctx?: ToolContext): ToolContext => {
  if (!ctx) throw new ToolError('caller', 'session tool requires a caller')
  return ctx
}

// The name a child was given (`title`), as its own `doc{title}`, which
// names it wherever a session is named (./name.ts `sessionName`).
let named = (g: Graph, title: unknown) =>
  typeof title == 'string' && title.trim() && g.vocab.comp('doc')
    ? { doc: { title: title.trim().replace(/\s+/g, ' ') } }
    : {}

let titleOf = (title: unknown, body: string) =>
  (typeof title == 'string' && title.trim()) ||
  body.trim().split('\n')[0].slice(0, 120)

let FORK_LATEST =
  'You are a fork of this conversation; do the work the latest message asks for, then report'

// A fork for one of several asks waiting: the person's words name it, and the
// others are not its work.
let forkAsk = (ask: string) =>
  'You are a fork of this conversation; do the work of this ask of theirs, then report. Their other asks are taken up apart from it:\n\n' +
  ask

let forkStarted = (
  child: Eid,
  request: Bundle,
  title: unknown,
) =>
  `Fork ${child} started for message ${request.entity.eid}` +
  (typeof title == 'string' ? ` (${title.trim()}).` : '.')

/** The model ask that produced a call, and the last entry it read. */
export let calledFrom = (
  ctx: Pick<Caller, 'call' | 'entries'>,
): { ask?: Bundle; anchor?: Bundle } => {
  let source = comp(ctx.call, 'call')?.source
  let ask = source
    ? ctx.entries.find((b) => b.entity.eid == source)
    : newestAsk(ctx.entries)
  let through = comp(ask, 'ask')?.through
  return { ask, anchor: ctx.entries.find((b) => b.entity.eid == through) }
}

/** One admission/write path for model delegation and user-created tasks. */
// The spend settings spawn, fork and `session_alert` share, where the graph
// keeps alerts.
let amounts = (description: string) => ({
  type: 'array',
  items: { type: 'string' },
  description,
})
let spending = (g: Graph) =>
  g.vocab.comp('spend_alert')
    ? {
      alert: amounts(
        "be knocked when its tree has spent this: '$5', or plan points as '2pt'",
      ),
      limit: amounts(
        "stop its tree at this spend, at the end of each step: '$20'",
      ),
    }
    : {}

let alerting = (g: Graph): Tool[] =>
  g.vocab.comp('spend_alert')
    ? [{
      name: 'session_alert',
      description:
        "Set spend alerts and hard limits on any session's tree (it and all it started), in dollars ('$5') or plan points ('2pt', estimated for Claude Haiku 5.5 only). You are knocked when the tree reaches one; a hard limit also stops its sessions at the end of their step. With neither, answers what the tree has spent and what is set.",
      parameters: {
        type: 'object',
        properties: {
          session: {
            type: 'string',
            description:
              'the session: its S- number, eid or harness id; yours is fine',
          },
          ...spending(g),
        },
        required: ['session'],
      },
      run: async (args, context) => {
        let ctx = caller(context)
        let session = (await sessionFor(g, String(args.session)))?.entity.eid
        if (!session) {
          throw new ToolError('session', `not a session: ${args.session}`)
        }
        let rows = await spendAlerts(
          g,
          session,
          await speaking(g, { entity: { eid: ctx.session } }),
          args,
        )
        if (rows.length) await g.apply(rows, { trusted: true })
        return await spendSaid(g, session)
      },
    }]
    : []

let delegation = (
  g: Graph,
  limits: ChildLimits,
  fork: boolean | 'latest',
  minted?: Bundle,
  submitted = false,
): Tool => ({
  name: fork ? 'fork' : 'spawn',
  ...fork ? { excludeFromForks: true } : {},
  step: fork == 'latest'
    ? { doing: 'Starting work…', done: 'Started work', icon: 'run' }
    : { doing: 'Starting a helper…', done: 'Started a helper', icon: 'run' },
  description: fork == 'latest'
    ? 'Default for delegating the latest request. The fork sees your conversation through that request and reports back automatically. Give it a short title. The harness supplies its only instruction. When the person has more than one ask waiting, fork once for each one that needs the work, naming it with ask.'
    : fork
    ? 'Fork your transcript before this tool turn with a prompt, a task, or both. Name the task whenever the work has one: it is claimed atomically, its title/body become the input, and your prompt follows them. The session holding the claim is the one owner: a task whose holder is at work or due to resume starts nothing, so send that holder what you know. If you disagree with how a finished task ended, comment on it rather than reopening it. Returns the concurrent child session id; completion is delivered automatically. For work of many steps or parts that run side by side; do what takes a call or two yourself.'
    : 'Start a fresh helper by assigning it a task: one that is open, or one you make first. The task is all it is given: its title and body, the words it cites, what it requires and what those came to, and its comments. So the task says what done looks like and links the words asking for it. The helper holds its claim, keeps what it finds on it, and its report is kept there and delivered to you automatically. To add something later, comment on the task. Several helpers are several tasks, with requires where one waits for another. A task whose holder is at work or due to resume starts nothing: comment on it instead. Returns the child session id immediately. For work of many steps or that needs a clean start; do what takes a call or two yourself.',
  parameters: {
    type: 'object',
    properties: {
      ...fork != 'latest'
        ? {
          ...limits.childProperties,
          ...fork
            ? { prompt: { type: 'string' }, instructions: { type: 'string' } }
            : {},
          // Not `required`: a turn under way when this changed still sends a
          // prompt, which a required task would refuse before it is kept.
          task: {
            type: 'string',
            description: fork
              ? 'task entity id or T-id'
              : 'The task it takes, by its id. Always name one.',
          },
          model: {
            type: 'string',
            description: 'model name, model entity id, or a tier: ' +
              GRADES.join(', '),
          },
          effort: {
            type: 'string',
            description:
              "The reasoning effort; left out, the parent's or the model's own. Higher effort writes more on every request: `max` can write several times the default's tokens, so it is for a problem a lower effort has fallen short on.",
          },
        }
        : {},
      title: {
        type: 'string',
        description:
          'A short name for the job, 3 to 6 words, as a person would name it. Lists of helpers show it.',
      },
      ...fork == 'latest'
        ? {
          ask: {
            type: 'string',
            description:
              'The ask this fork takes, quoted word for word from the person, when they have more than one waiting. Omit it to take their latest message.',
          },
        }
        : {},
      ...fork != 'latest'
        ? {
          report: {
            type: 'string',
            enum: ['resume', 'record'],
            description:
              'Record a successful report without starting a turn, or resume this conversation when it finishes. Failures and reports a turn is waiting for still reach it.',
          },
        }
        : {},
      ...limits.spendAlerts == false ? {} : spending(g),
    },
    ...fork == 'latest' ? { additionalProperties: false } : {},
  },
  run: async (args, context) => {
    let called = caller(context)
    let ctx: Caller = { ...called, entries: await called.entries() }
    let latest = fork == 'latest'
    // A cached offer or a replay can still send the earlier tool's fields.
    if (latest) {
      let ask = typeof args.ask == 'string' && args.ask.trim()
      let { alert, limit } = limits.spendAlerts == false
        ? {} as typeof args
        : args
      args = {
        title: args.title,
        ...ask ? { ask } : {},
        report: 'record',
        alert,
        limit,
      }
    }
    if (
      !latest && args.task == null && args.prompt == null
    ) {
      throw new ToolError(
        'spawn',
        fork ? 'name a prompt, a task, or both' : 'name the task it takes',
      )
    }
    if (
      args.task != null && (typeof args.task != 'string' || !args.task.trim())
    ) {
      throw new ToolError('task', 'a nonempty task id is required')
    }
    if (
      !latest && args.prompt != null &&
      (typeof args.prompt != 'string' || !args.prompt.trim())
    ) {
      throw new ToolError('prompt', 'a nonempty prompt is required')
    }
    let eid = childOf(ctx.call.entity.eid)
    let at = latest ? calledFrom(ctx).anchor : undefined
    let request = at &&
      forkRequest(ctx.session, at, ctx.entries, args.ask as string | undefined)
    let started = at ? forkStarted(eid, request ?? at, args.title) : eid
    // The words a fresh helper was started for, whose files it can copy
    // (yaks.app's operator_attachment): the parent's latest request.
    let from = !fork && !minted && !submitted
      ? calledFrom(ctx).anchor
      : undefined
    let asked = from && forkRequest(ctx.session, from, ctx.entries)
    if (await row(g, eid)) return started
    // An older request or a model guessing the tool name can still call it.
    if (fork && !minted && (await row(g, ctx.session))?.fork) {
      throw new ToolError(
        'fork',
        'You are a fork already: do this task here yourself, and give your report as your final reply.',
      )
    }
    return admit(g, ctx.session, limits, async () => {
      // A concurrent replay may have waited behind the original admission.
      if (await row(g, eid)) return started
      // A fresh helper is given its task and nothing beside it. Words sent
      // with one, as callers did before, are kept on the task: as its body
      // where none was named.
      let assigns = !fork && !minted && !!g.vocab.comp('task') &&
        !!g.vocab.comp(CLAIM)
      let extra = assigns
        ? [args.prompt, args.instructions].filter(Boolean).join('\n\n')
        : ''
      let seen = await limits.sight?.(ctx.session) ?? g
      let task = minted ??
        (args.task != null
          ? await taskRow(seen, String(args.task))
          : assigns
          ? {
            entity: { eid: briefTask(eid) },
            task: {},
            doc: { title: titleOf(args.title, extra) },
            ...await limits.briefTask?.(ctx.session),
          }
          : undefined)
      let edit: Bundle | undefined
      if (assigns && extra) {
        let added = adding(task!, extra)
        task = added.task
        edit = args.task == null ? added.task : added.edit
      }
      let work = minted
        ? await g.read(line`.task .claim.session=${ctx.session}`)
        : []
      let parents = work.length ? work.map((b) => b.entity.eid) : [ctx.session]
      // A stored task names entities by eid; the helper reads their ids, as
      // its claimed specification says them.
      let doc = comp(
        minted ?? (task && (await shown(g)([task]))[0]),
        'doc',
      )
      let prompt = latest
        ? args.ask ? forkAsk(String(args.ask)) : FORK_LATEST
        : minted
        ? doc?.body || doc?.title || ''
        : assigns
        ? (await briefing(seen, [task!]))[0]
        : task
        ? [doc?.title, doc?.body, args.prompt].filter(Boolean).join('\n\n')
        : args.prompt
      if (minted && limits.taskDefaults) {
        args = { ...await limits.taskDefaults(ctx.session, eid), ...args }
      }
      if (minted) ctx = { ...ctx, entries: await transcript(g, ctx.session) }
      let { ask, anchor } = calledFrom(ctx)
      let inherited = latest
        ? comp(ask, 'using') ??
          usingBefore(ctx.entries, anchor && seqOf(anchor))
        : usingBefore(ctx.entries)
      let using = { ...inherited }
      // A child is new work. The parent's realtime request is not the child's.
      delete using.realtime
      let models: Bundle[] = []
      // A tier is routed when the child's first step runs, as `--tier` is.
      let tier = GRADES.find((grade) => grade == args.model)
      if (tier) {
        delete using.provider
        delete using.model
        delete using.account
        using.grade = tier
        using.work ??= 'code'
      } else if (args.model != null) {
        // A model is named by its id or by its own name. The provider in force
        // stays only while it serves the model; otherwise the resolver picks
        // one of the model's providers. A name nothing knows yet becomes a
        // requested model (@yaks/model `requesting`): the provider in force is
        // asked for it, and only its answer records that it serves it. Until
        // then nobody serves it, so a helper started meanwhile asks the
        // provider in force too.
        let said = String(args.model)
        let known = await row(g, said)
        let model = known?.model ? said : identityEid('model', [said])
        using.model = model
        // A named model is asked for itself, not the parent's tier.
        delete using.grade
        delete using.account
        let held = known?.model ? known : await row(g, model)
        if (held && !held.pending) {
          let offers = await g.read(line`.serves .edge.to=${model}`)
          if (!offers.some((o) => comp(o, 'edge')?.from == using.provider)) {
            delete using.provider
          }
        } else if (!held) {
          models.push({
            entity: { eid: model },
            model: { name: said, offered: false },
            pending: {},
          })
        }
      }
      // Legacy base instructions are inherited; child guidance is additive.
      for (let key of ['effort']) {
        if (args[key] != null) using[key] = String(args[key])
      }
      if (limits.using) using = await limits.using(using, inherited ?? {})
      // Never inherit the unanswered delegation call (or any sibling calls).
      if (minted) {
        // User tasks reference a contiguous parent prefix. Only an active
        // attempt can still change it; terminal attempts must not pin future
        // forks to an old boundary. Inputs after this boundary remain in the
        // parent, rather than being copied into the child.
        let active = ctx.entries.findIndex((b) =>
          (b.attempt as Comp | undefined)?.state == 'inflight'
        )
        anchor = active == 0
          ? undefined
          : ctx.entries.at(active < 0 ? -1 : active - 1)
      }
      if (fork && !anchor && !minted) {
        throw new ToolError('fork', 'no prefix to fork')
      }
      if (
        fork && anchor &&
        ctx.entries.some((b) =>
          (b.attempt as Comp | undefined)?.state == 'inflight' &&
          Number((b.entry as Comp)?.seq) <= Number((anchor!.entry as Comp)?.seq)
        )
      ) {
        throw new ToolError(
          'fork',
          'Cannot inherit an in-flight response; wait for its completion',
        )
      }

      // Fork history is immutable. Fresh children receive the same shared
      // snapshots, never a filesystem reread or a replacement persona.
      let context: Bundle[] = fork
        ? []
        : ctx.entries.filter((b) =>
          (b.prompt as Comp | undefined)?.scope == 'shared'
        ).map((b, i) => ({
          entity: { eid: derivedEid(eid + ':shared:' + i) },
          content: { body: textOf(b) },
          prompt: { ...(b.prompt as Comp) },
        }))
      if (fork && !latest) {
        context.push({
          entity: { eid: derivedEid(eid + ':fork-context') },
          prompt: { scope: 'local', source: 'harness:fork' },
          content: {
            body:
              'You are a fork of the conversation above, started for the task below. Do it here yourself: you already hold all of its context, so forking it again only repeats you. Start a fresh subagent only for a separate part that needs a clean start. Your final reply is your report to the parent and ends your work, so give it when the task is done, not before.',
          },
        })
      }
      if (args.instructions != null && !assigns) {
        context.push({
          entity: { eid: derivedEid(eid + ':guidance') },
          prompt: { scope: 'local', source: 'delegation:instructions' },
          content: { body: String(args.instructions) },
        })
      }
      // Apart from the input, which is the task's words alone: what reads a
      // helper's request (its model's choice, its chat's notice) reads that.
      if (assigns) {
        context.push({
          entity: { eid: derivedEid(eid + ':task') },
          prompt: { scope: 'local', source: 'harness:task' },
          content: {
            body: [
              await holding(seen, task!),
              await others(g, task!.entity.eid, ctx.session),
            ].filter(Boolean).join('\n\n'),
          },
        })
      }
      context = context.map((b) => ({
        ...b,
        entry: {
          session: eid,
          ...comp(b, 'prompt')?.source == 'delegation:instructions'
            ? { from: 'your parent session' }
            : {},
        },
      }))
      let cold = latest && request && anchor && limits.forkRecap
        ? coldFork(ctx.entries, ctx.session, request, anchor)
        : undefined
      let recap = cold && request
        ? await limits.forkRecap?.(request, cold.visible)
        : undefined
      let order = await tail(g)
      let alerts = await spendAlerts(
        g,
        eid,
        await speaking(g, { entity: { eid: ctx.session } }),
        args,
      )
      await g.apply([
        ...alerts,
        ...minted
          ? [{
            entity: { eid: derivedEid('notice:' + eid) },
            entry: {
              session: ctx.session,
            },
            notice: { child: eid, task: minted.entity.eid },
            content: {
              body: [
                'Task: ' + String(doc?.title ?? ''),
                'Origin: user-created task, automatically delegated to child ' +
                eid,
                'Request:',
                String(doc?.body ?? ''),
              ].join('\n'),
            },
          }]
          : [],
        ...models,
        ...context,
        ...edit ? [edit] : [],
        ...minted
          ? [
            minted,
            ...parents.map((parent) =>
              link(parent, 'contains', minted.entity.eid)
            ),
          ]
          : [],
        // A holder that came to rest hands the task over (./takeover.ts).
        ...task ? [await taking(g, task.entity.eid, eid)] : [],
        {
          entity: { eid },
          dispatch: { state: 'queued', args: JSON.stringify(args), order },
          session: { id: eid, ...task ? { task: task.entity.eid } : {} },
          native: {},
          spawned: {
            parent: ctx.session,
            ...args.report == 'resume' || args.report == 'record'
              ? { report: args.report }
              : {},
            ...(await spawnedOf(g, ctx.session))?.notice
              ? { notice: true }
              : {},
            ...minted || submitted ? {} : { call: ctx.call.entity.eid },
            ...asked ? { request: asked.entity.eid } : {},
          },
          ...fork && anchor
            ? {
              fork: {
                from: anchor.entity.eid,
                ...request ? { request: request.entity.eid } : {},
                ...recap && cold?.before ? { elided_before: cold.before } : {},
              },
            }
            : {},
          ...named(g, args.title ?? (assigns ? doc?.title : undefined)),
        },
        ...recap
          ? [{
            entity: { eid: derivedEid(`${eid}:recap`) },
            entry: { session: eid },
            content: { body: recap },
            prompt: { scope: 'recap', source: 'harness:recap' },
            system: {},
          }]
          : [],
        {
          entity: { eid: derivedEid(`${eid}:input`) },
          entry: {
            session: eid,
            ...latest ? {} : { from: 'your parent session' },
          },
          content: { body: prompt },
          ...latest
            ? {
              prompt: { scope: 'local', source: 'harness:fork' },
              system: {},
            }
            : {},
          using,
          // What a steered turn starts is steered: a call made where someone
          // else's words may be asking hands its child those words' mark, so
          // the child's own turn is steered too (./answer.ts `steered`),
          // judged for whom the call's turn works (`askedFor`).
          ...!minted && !submitted &&
              steered(ctx.entries, askedFor(ctx.entries, ctx.call))
            ? { heard: {} }
            : {},
        },
      ], { trusted: true })
      return started
    })
  },
})

/** Submit helper work from an outside caller, without inventing a model tool
 * call in the parent's transcript. It shares the model's admission path. */
export let spawnChild = async (
  g: Graph,
  session: Eid,
  args: Record<string, unknown>,
  limits: ChildLimits = {},
  source: Eid = crypto.randomUUID(),
): Promise<Eid> =>
  wordsOf(
    await delegation(g, limits, false, undefined, true).run(args, {
      session,
      call: { entity: { eid: source } },
      entries: () => transcript(g, session),
    }),
  )

/** Submit a microtask under the session's claimed work (or the session when
 * it holds no task). The task, containment, child and claim commit together:
 * queued work is accepted without preparing a checkout. No filing metadata is inherited.
 * The first line is the title; the complete submitted text is kept as body.
 * This is called by a person, not by a model, so delivery is an ordinary
 * input. */
export let taskEntry = async (
  g: Graph,
  session: Eid,
  text: string,
  limits: ChildLimits = {},
): Promise<{ task: Eid; child: Eid }> => {
  if (!text.trim()) throw new ToolError('task', 'a nonempty task is required')
  if (!(await row(g, session))?.session) {
    throw new ToolError('session', `not a session: ${session}`)
  }
  let task = crypto.randomUUID()
  let minted: Bundle = {
    entity: { eid: task },
    doc: { title: text.trim().split('\n')[0].slice(0, 120), body: text },
    task: {},
  }
  let child = await delegation(g, limits, true, minted).run({ task }, {
    session,
    // Identity only; no fabricated tool call is written into the transcript.
    call: { entity: { eid: task } },
    entries: () => transcript(g, session),
  })
  return { task, child: wordsOf(child) }
}

/** The model-facing tools: fork and spawn use the same admission and spawn
 * write as taskEntry, then {@link contextTools}. */
export let sessionTools = (g: Graph, limits: ChildLimits = {}): Tool[] => {
  let fork = delegation(g, limits, limits.forkLatest ? 'latest' : true)
  let spawn = delegation(g, limits, false)
  return [fork, spawn, ...alerting(g), ...contextTools(g), {
    name: 'notice',
    description:
      'Append your words as passive context to a session without waking it, identified as coming from your session. Sequence is assigned atomically; do not guess entry.seq.',
    parameters: {
      type: 'object',
      properties: {
        session: {
          type: 'string',
          description:
            'the session it goes to: its S- number, eid or harness id',
        },
        body: { type: 'string' },
        eid: {
          type: 'string',
          description: 'optional idempotent entry identity',
        },
      },
      required: ['session', 'body'],
    },
    run: async (args, context) => {
      let ctx = caller(context)
      // Resolve the session the way the session tools in tools.ts do
      // (./who.ts `sessionFor`): its S- number, its eid or its harness id.
      let found = await sessionFor(g, String(args.session), ['session.id'])
      if (!found) {
        throw new ToolError('session', 'not a session: ' + args.session)
      }
      let added = await appendEntry(g, found.entity.eid, String(args.body), {
        notice: true,
        from: `session ${ctx.session}`,
        eid: args.eid == null ? undefined : String(args.eid),
      })
      return added[0].entity.eid
    },
  }, {
    name: 'wait',
    waits: true,
    // It only reads, so a worker that leaves hands the call to the next one.
    defers: () => true,
    description:
      'Wait on direct children or tasks. Tasks wait until settled with no open dependencies; returns status when complete or the timeout passes, marking `timedOut` what had not finished.',
    parameters: {
      type: 'object',
      properties: {
        children: { type: 'array', items: { type: 'string' }, minItems: 1 },
        tasks: { type: 'array', items: { type: 'string' }, minItems: 1 },
        timeout: {
          type: 'number',
          description: 'milliseconds (default 60000)',
        },
      },
    },
    run: async (args, context) => {
      let ctx = caller(context)
      if ((args.tasks == null) == (args.children == null)) {
        throw new ToolError('wait', 'name either tasks or child sessions')
      }
      let named = args.tasks ?? args.children
      if (
        !Array.isArray(named) || !named.length ||
        named.some((s) => typeof s != 'string')
      ) {
        throw new ToolError('wait', 'name at least one task or child session')
      }
      let ids = [...new Set(named as string[])]
      // Each look reads only what decides the answer: a task's status marks,
      // a child's place and transcript status. A child's output is read once,
      // for the answer.
      let marks = statusComps(g.vocab)
      if (args.tasks != null) {
        ids = await Promise.all(
          ids.map(async (id) => (await taskRow(g, id, marks)).entity.eid),
        )
      }
      for (let id of args.tasks == null ? ids : []) {
        if (await parentOf(g, id) != ctx.session) {
          throw new ToolError('children', `not your child: ${id}`)
        }
      }
      let ms = Number(args.timeout ?? 60_000)
      if (!Number.isFinite(ms) || ms < 0) {
        throw new ToolError('timeout', 'invalid timeout')
      }
      let clock = limits.clock ?? system
      // Counted from the call, so a worker that takes it up again waits only
      // what is left.
      let asked = Date.parse(String(comp(ctx.call, 'created')?.at))
      let end = Math.min(asked || Infinity, clock.now()) + ms
      let back = await aside(g, ctx.session, limits, ctx.signal)
      let task = async (id: Eid) => ({
        task: id,
        status: taskStatus(g.vocab, await taskRow(g, id, marks)),
        done: await done(g, id),
      })
      let child = async (session: Eid) => {
        let state = dispatchStatus(await childPlace(g, session))
        let now = await entryStatus(g, session)
        return state == 'queued' && now != 'stopped' ? 'queued' : now
      }
      let ended = (status: string) =>
        ['settled', 'failed', 'stopped'].includes(status)
      try {
        for await (
          let over of changes(g, {
            timeout: end - clock.now(),
            signal: ctx.signal,
            clock,
          })
        ) {
          // The step withdrawn or the process leaving: no answer to give.
          ctx.signal?.throwIfAborted()
          if (args.tasks != null) {
            let results = await Promise.all(ids.map(task))
            if (results.every((r) => r.done) || over) {
              return JSON.stringify(
                results.map((r) => r.done ? r : { ...r, timedOut: true }),
              )
            }
          } else {
            let states = await Promise.all(ids.map(child))
            if (states.every(ended) || over) {
              let text = JSON.stringify(
                await Promise.all(ids.map(async (session, n) => {
                  let last = await newestOf(g, session)
                  return {
                    session,
                    status: states[n],
                    output: last ? textOf(last) : '',
                    ...ended(states[n]) ? {} : { timedOut: true },
                  }
                })),
              )
              // A child's output is its report, `heard` as it is anywhere.
              let heard = (await Promise.all(ids.map((c) => overheard(g, c))))
                .some(Boolean)
              return heard ? { text, with: { heard: {} } } : text
            }
          }
        }
        throw new Error('wait ended without a final read')
      } finally {
        await back()
      }
    },
  }, {
    name: 'stop',
    description:
      'Stop a session and every helper under it. The step each is in is withdrawn and none starts another until it is sent new input.',
    parameters: {
      type: 'object',
      properties: {
        session: {
          type: 'string',
          description: 'its S- number, eid or harness id',
        },
      },
      required: ['session'],
    },
    run: async (args, context) => {
      let ctx = caller(context)
      let found = await sessionFor(g, String(args.session), ['session.id'])
      if (!found) {
        throw new ToolError('session', 'not a session: ' + args.session)
      }
      let { by } = await speaking(g, { entity: { eid: ctx.session } })
      return await stopAll(g, found.entity.eid, by, ctx.session)
        ? `${args.session} stopped, with every helper under it`
        : `${args.session} was not working, so there was nothing to stop`
    },
  }]
}

/** The session `session` works for: up its `spawned` links to a person's
 * conversation, or to a session started on its own (`spawned.quiet`). */
export let topOf = async (g: Graph, session: Eid): Promise<Eid> => {
  let link = await spawnedOf(g, session)
  if (!link?.parent || link.quiet != null) return session
  return topOf(g, String(link.parent))
}

// What a helper was asked, in a line: its title, else the first words it
// was started with.
let askedOf = async (g: Graph, helper: Eid) => {
  let title = String(comp(await row(g, helper, ['doc']), 'doc')?.title ?? '')
  if (title) return title
  let opening = await g.read(
    line`.entry.session=${helper}&.order=entry.seq&.limit=3&*`,
  )
  let first = opening.find((b) => !b.prompt && b.content)
  return textOf(first ?? { entity: { eid: helper } }).trim().split('\n')[0]
    .slice(0, 80) || 'a piece of work'
}

/**
 * Stop `session` and every helper under it, however deep, in one write: the
 * step each is in is withdrawn (./run.ts), and none goes on past it until new
 * words reopen it. A helper `by` stops says who stopped it in its stop, which
 * the session that started it reads in its report (`deliverChild`), and the
 * conversation it works for ({@link topOf}), where that is further up, is told
 * of its end in a notice, as a passive child's is (./child-notice.ts), which
 * no report of its own would tell it and which starts no turn. A session `via`
 * stops is named in its stop instead. A run held by a process of its own is
 * asked to stop on its session, which is what signals that process
 * (@yaks/spawn), and a wait on budget goes, so nothing resumes. Answers whether
 * any of them was working or waiting; where none was, nothing is written.
 */
export let stopAll = async (
  g: Graph,
  session: Eid,
  by: Eid | undefined,
  via?: Eid,
): Promise<boolean> => {
  let helpers: Eid[] = []
  for (let parents = [session]; parents.length;) {
    parents = (await g.read(line`.spawned.parent=${parents}`))
      .map((b) => b.entity.eid)
    helpers.push(...parents)
  }
  // Each one's status as the store computes it (`session.status`): a tree of
  // hundreds read transcript by transcript costs more than a request has.
  let busy: Eid[] = [], idle: Eid[] = []
  let managed = new Set<Eid>(), unowned: Eid[] = []
  let comps = ['session', 'native', 'process'].filter((c) => g.vocab.comp(c))
  for (let b of await g.get([session, ...helpers], comps)) {
    if (b.process && !b.native) managed.add(b.entity.eid)
    let status = comp(b, 'session')?.status
    if (status == 'pending' || status == 'running' || status == 'queued') {
      busy.push(b.entity.eid)
      if (!b.process && !b.native) unowned.push(b.entity.eid)
    } else if (status != 'stopped') idle.push(b.entity.eid)
  }
  // A command line's run asked for but not started yet has no process to say
  // whose it is. Its model does, and a stop on its session keeps it unstarted.
  await Promise.all(unowned.map(async (s) => {
    if (await outside(g, s, await usingOf(g, s))) managed.add(s)
  }))
  let link = await spawnedOf(g, session)
  let waits = [...(await planWaits(g, [session, ...helpers])).keys()]
  if (!busy.length && !waits.length && !link?.notice) return false
  // The person as the model knows them: the id their own words are labeled
  // with (@yaks/harness `senders`).
  let called = async (eid: Eid) =>
    human(g.vocab)(await row(g, eid, []) ?? { entity: { eid } })
  let person = link && by && !via ? await called(by) : ''
  let stopper = via ? await called(via) : ''
  let parent = String(link?.parent ?? '')
  let top = link ? await topOf(g, parent) : ''
  let leave =
    "so leave it stopped, and don't start its work again another way, until you have talked with them."
  await g.apply([
    ...top && top != parent
      ? [{
        entity: { eid: crypto.randomUUID() },
        entry: { session: top },
        notice: { child: session },
        delivery: { child: session, outcome: 'stopped' },
        content: {
          body: via
            ? `Session ${stopper} stopped helper ${session}.`
            : `The person (${person}) stopped helper ${session} ("${await askedOf(
              g,
              session,
            )}"), which one of your helpers started, ${leave}`,
        },
        $actor: { by, via: via ?? top },
      }]
      : [],
    ...(await Promise.all(waits.map((s) => unwait(g, s)))).flat(),
    ...[...managed].map((s) => ({
      entity: { eid: s },
      stop: {},
      $actor: { by, via: via ?? s },
    })),
    ...[...busy, ...idle].filter((s) => !managed.has(s)).map((s) => ({
      entity: { eid: crypto.randomUUID() },
      entry: { session: s },
      stop: {},
      content: {
        body: via
          ? `Stopped by session ${stopper}.`
          : link && s == session
          ? `The person (${person}) stopped helper ${session}, ${leave}`
          : 'Stopped by the person watching.',
      },
      $actor: { by, via: via ?? s },
    })),
  ], { trusted: true })
  return true
}

/** Stop a fork under the same conversation when its request changes. */
export let stopFork = (g: Graph, by: Eid): Tool => ({
  name: 'session_stop',
  description:
    'Stop an earlier fork of this conversation when the person changes what the work is for.',
  parameters: {
    type: 'object',
    properties: {
      session: {
        type: 'string',
        description: 'The earlier fork’s session id.',
      },
    },
    required: ['session'],
  },
  run: async ({ session }, context) => {
    let ctx = caller(context)
    let id = String(session)
    let [target] = await g.get([id], ['spawned', 'fork'])
    if (
      !target?.fork || id == ctx.session ||
      comp(target, 'spawned')?.parent != await topOf(g, ctx.session)
    ) {
      throw new ToolError(
        'session',
        'Name an earlier fork of this conversation.',
      )
    }
    return JSON.stringify({
      session: id,
      stopped: await stopAll(g, id, by, ctx.session),
    })
  },
})

/** Build one idempotent completion receipt, while holding the parent's queue.
 * The final-entry-derived id also allows a child to be sent another turn. */
export let deliverChild = async (
  g: Graph,
  child: Eid,
  now: number = Date.now(),
): Promise<number | undefined> => {
  let self = await row(g, child)
  let link = comp(self, 'spawned')
  if (!link?.parent || !await row(g, String(link.parent))) return
  if (link.notice && link.report == null) {
    return childNotice(g, child, link, now, () => workingChildren(g, child))
  }
  // A settled child's receipt usually already exists. Inspect its local tail
  // before materializing the inherited prefix (which can be very large).
  let [tail] = await g.read(
    line`.entry.session=${child}&.order=-entry.seq&.limit=1&*`,
  )
  // The task it was given, which lets go of the child's claim once done.
  let tasks = g.vocab.comps.includes('task')
    ? await g.get(await workedOn(g, child))
    : []
  let task = tasks.find((b) => b?.task)
  let ready = task &&
    await done(g, task.entity.eid)
  let reported = (last: Bundle | undefined) =>
    last?.checkpoint && comp(self, 'fork')?.request ? forkMark(g, child) : last
  let last = await reported(tail ?? await newestOf(g, child))
  if (!last) return
  // A parent's own completion is already known to it: the completion came
  // through it (`via`; `by` is the actor it works for). Fall back to the
  // ordinary child receipt identity: a new child response must still arrive,
  // while an already delivered response must not echo on completion/restart.
  // A task made from the helper's own words is no news beside its answer, and
  // each later answer is told too.
  let announceTask = ready && task!.entity.eid != briefTask(child) &&
    (taskStatus(g.vocab, task!) != 'done' ||
      comp(task, 'completed')?.via != String(link.parent))
  let receipt = (last: Bundle) =>
    derivedEid(
      announceTask
        ? `delivery:${child}:task:${task!.entity.eid}:${
          taskStatus(g.vocab, task!)
        }`
        : `delivery:${child}:${last.entity.eid}`,
    )
  let eid = receipt(last)
  if (await row(g, eid)) return
  let status = await entryStatus(g, child)
  // A new receipt still requires the full transcript's terminal outcome.
  if (!['settled', 'failed', 'stopped'].includes(status)) return
  // A child whose own helpers still work has not answered yet: their reports
  // will wake it, and one call reports once, after they end.
  if (status == 'settled' && await workingChildren(g, child)) return
  // The model may have finished while the fast-path reads were awaiting.
  // Use the same terminal snapshot for the receipt identity and its text:
  // what ended the turn, not a result that landed since.
  last = await reported(await endOf(g, child, status))
  if (!last) return
  eid = receipt(last)
  if (await row(g, eid)) return
  let message = announceTask
    ? `task ${calledIn(g, task!)} ${taskStatus(g.vocab, task!)}`
    : `child ${child} ${status}`
  let notice = await row(g, derivedEid('notice:' + child))
  let context = notice?.notice
    ? textOf(notice) + '\nOutcome: child ' + status +
      (ready ? '; task ' + taskStatus(g.vocab, task!) : '') + '\nResult:\n'
    : ''
  let parent = String(link.parent)
  let [parentRow] = await g.rows(
    line`.entity.eid=${parent}&.fields=session.ended,session.task`,
  )
  // Keep receipts for task sessions even when the task was cancelled. They
  // are passive once stopped, and never reopen a closed session.
  let stopped = await entryStatus(g, parent) == 'stopped'
  if (stopped && !parentRow?.['session.task']) return
  let open = (await openOf(g, parent)).some((b) => b.entity.eid == link.call)
  // A stop the parent made is known to it already, so its receipt starts no
  // turn.
  let own = status == 'stopped' && comp(last, 'created')?.via == parent
  let record = !open &&
    (stopped || own || parentRow?.['session.ended'] === true ||
      link.report == 'record' && status == 'settled' && (!task || ready) &&
        !!textOf(last))
  // The parent's `using` in force rides on the receipt: it is the request for
  // the turn the receipt calls for (./run.ts).
  let using = await usingOf(g, parent)
  try {
    await g.apply([
      {
        entity: { eid },
        $was: { entry: { session: token(null) } },
        entry: {
          session: parent,
        },
        content: { body: message + '\n' + context + textOf(last) },
        delivery: {
          child,
          outcome: status,
          ...link.report ? { through: last.entity.eid } : {},
        },
        ...record ? { notice: { child } } : {},
        ...open ? { result: { call: link.call } } : {},
        ...using && !record && !stopped ? { using } : {},
        ...await overheard(g, child) ? { heard: {} } : {},
      },
      ...link.notice ? [{ entity: { eid: child }, completed: {} }] : [],
      ...link.notice && !record
        ? [{ entity: { eid: parent }, completed: null }]
        : [],
    ], { trusted: true })
  } catch (error) {
    if (!(error instanceof Stale) || error.eid != eid) throw error
  }
}
