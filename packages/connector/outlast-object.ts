// The Durable Object that keeps an outlasting connector call and its reply.
// Its host supplies the tools, a fresh directory, and the preview builder.
import { CallError } from '@yaks/tools/errors'
import { graph, mint } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { storage } from '@yaks/durable-object/store'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab, pick } from '@yaks/vocab/runtime'
import { Durable, type State } from '@yaks/durable-object/object'
import { type Jobs, jobs } from '@yaks/durable-object'
import type { Clock } from '@yaks/fp'
import { evicted } from '@yaks/durable-object/resets'
import { caught, toolTags } from '@yaks/workerd/defects'
import { narrowed } from '@yaks/identity/grants'
import {
  type Attempt,
  type Calls,
  type Ended,
  type Heard,
  type Keep,
  KEPT,
  type KeptRun,
  outlasting,
  type Receipt,
  receipting,
  type Run,
  type RunResults,
  runResults,
} from '@yaks/tools/outlast'
import { type Clock as Timing, clock } from '@yaks/workerd/timing'
import type { CodeTools, ScriptRun } from './code-tools.ts'
import type { AppWork, Asked, Result } from './outlasted-call.ts'
import type { ConnectorTool } from './connector-roster.ts'
import { type Calls as ToolCalls, looks } from './connector-calls.ts'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { followsApp, type Target } from '@yaks/feedback/session'
import { rememberApp, type WireEnv } from './person-wire.ts'

let replaying = (tool: ConnectorTool<never> | undefined) =>
  tool?.outlasts?.resumable
    ? 'preparation'
    : tool && !tool.openWorld && (tool.readOnly || tool.idempotent)
    ? 'repeat'
    : undefined

/** The context shared by a new call and a replay. */
export type OutlastContext = {
  dir: Directory
  reopen?: (fresh?: boolean) => Directory
  person: string
  doing?: (step: string) => void
  beforeEffect?: () => Promise<void>
  clock?: Timing
  who?: Asked['who']
  talk?: Asked['talk']
  surface?: 'operator'
  call?: string
  following?: { settled: (tool: string) => Promise<string | undefined> }
  activityApp?: (app: App) => void
}

/** How the host builds and retries a preview named by its release state. */
export type PreviewJobs<I, O> = {
  name: (input: I) => string
  build: (input: I) => Promise<O>
  failed: (input: I, reason: string, error?: unknown) => O
  retry: (error: unknown) => number | undefined
  /** an answer the next ask does not hear (@yaks/durable-object `job`) */
  passing: (answer: O) => boolean
}

/** Host capabilities used to re-enter a tool as the caller who asked for it. */
export type OutlastHost<C, I, O> =
  & Pick<ToolCalls<C>, 'running' | 'answered'>
  & {
    open: () => Directory
    context: (ctx: Omit<OutlastContext, 'following'>) => C
    operator: (
      asked: Asked & { operator: NonNullable<Asked['operator']> },
      space: Space,
      open: () => Directory,
    ) => Promise<Pick<OutlastContext, 'dir' | 'reopen'>>
    /** `home` is the space of the Operator that asked, where one did */
    follow: (ctx: C, work: AppWork, home?: string) => void
    scripted: CodeTools<C>['scripted']
    preview: () => Promise<PreviewJobs<I, O>>
    tool: (name: string) => ConnectorTool<C> | undefined
    wire: WireEnv
  }

type Options = {
  script?: ScriptRun
  beforeEffect?: () => Promise<void>
  recover?: boolean
  /** When the object took the call, so the time its receipt and run
   * records took before the run is a stage (`outlast_entered`). */
  entered?: number
}

let ran = async <C extends OutlastContext, I, O>(
  host: OutlastHost<C, I, O>,
  t: ConnectorTool<C> | undefined,
  asked: Asked,
  doing: (step: string) => void,
  options: Options = {},
): Promise<Ended> => {
  if (!t && asked.tool != 'code_mode') {
    return { refused: { code: 'missing', text: `no tool ${asked.tool}` } }
  }
  let { space, spaceEid } = asked.who ?? {}
  let { open } = host
  let reopen = () => {
    let dir = open()
    return space || spaceEid ? narrowed(dir, space ?? undefined, spaceEid) : dir
  }
  let c = clock()
  if (options.entered != null) {
    c.include(`outlast_entered;dur=${Date.now() - options.entered}`)
  }
  let ctx = host.context({
    dir: reopen(),
    reopen,
    person: asked.person,
    doing,
    beforeEffect: options.beforeEffect,
    clock: c,
    ...asked.who ? { who: asked.who } : {},
    ...asked.talk ? { talk: asked.talk } : {},
  })
  // Followed here, where the tool enters its app: the door that took the call
  // never does.
  if (asked.work) host.follow(ctx, asked.work, asked.operator?.space)
  let app: Omit<Target, 'at'> | undefined
  if (followsApp(asked.tool)) {
    ctx.activityApp = (at) => app = { app: at.eid, space: at.space }
  }
  try {
    let said = await c.counting(async () => {
      if (asked.operator) {
        let opening = c.since()
        let home = await open().at(asked.operator.space)
        if (!home || home.trashed) {
          throw new CallError('missing', 'The Operator’s space is gone.')
        }
        let { dir, reopen } = await host.operator(
          { ...asked, operator: asked.operator },
          home,
          open,
        )
        Object.assign(ctx, { dir, reopen, surface: 'operator' })
        opening('operator_context')
      }
      if (t) {
        if (!options.recover) {
          let out = await host.running(ctx, t)(asked.args, asked.call)
          let lacks = await ctx.following?.settled(asked.tool)
          return lacks
            ? [...out, { entity: { eid: '$said' }, content: { body: lacks } }]
            : out
        }
        let invocation = { ...ctx, call: asked.call }
        let out = await t.recover?.(invocation, asked.args)
        if (!out && asked.recover) return []
        if (!out) throw Error('An interrupted tool run has no recorded result.')
        return await host.answered(
          invocation,
          out,
          asked.call,
          looks(t, asked.args),
        )
      }
      return await host.scripted(ctx, {
        entity: { eid: asked.call ?? mint() },
        call: { args: asked.args },
        $actor: {
          by: asked.person,
          ...asked.who?.instrument ? { via: asked.who.instrument } : {},
        },
      }, options.script)
    })
    let context = app && { ...app, at: host.wire.CLOCK?.now() ?? Date.now() }
    if (context && asked.mcpSession) {
      await rememberApp(host.wire, asked.person, asked.mcpSession, context)
    }
    return { said, timing: c.header('tool_'), context }
  } catch (e) {
    if (e instanceof CallError) {
      return {
        refused: {
          code: e.code,
          text: e.message,
          ...e.detail ? { summary: e.summary } : {},
        },
        timing: c.header('tool_'),
      }
    }
    if (evicted(e) && options.beforeEffect) throw e
    caught(e, toolTags(asked.tool, asked.args))
    return {
      timing: c.header('tool_'),
      failed: `${asked.tool} failed on our side, and we have been told: ${
        e instanceof Error ? e.message : String(e)
      }`,
    }
  }
}

let vocab = loadVocab([
  pick(toolsDoc, ['result']),
  pick(provenanceDoc, ['updated']),
])

type Replay = { object: string; asked: Asked }

// How long a handle finds its run: past any run, whose answer is kept KEPT
// from when it ends.
let ISSUED = 24 * 60 * 60_000
let handleEid = (handle: string) => derivedEid('outlast-handle:' + handle)

// Preview receipts keep the same key across incarnations.
let PREVIEWS = 'preview-jobs'
// A preview build takes seconds. One still going after this is stuck, and is
// told so well before the runtime ends its alarm at 15 minutes.
let BUILDING = 5 * 60_000
type Previews<I, O> = Jobs<I, O> & { name: (work: I) => string }

/** The invocation host keeps issued handles in a private graph. It is one
 * per caller, tool and target (@yaks/connector/outlast-home `homeOf`), and each run key
 * it is asked under (`object`, the caller's arguments) has calls of its own:
 * the run they join, and the answer of one nobody heard. An app's preview
 * jobs share one too (@yaks/release/preview `previewHome`). */
export class Outlast<C extends OutlastContext, I, O extends object>
  extends Durable {
  #runs = new Map<string, Calls<Replay>>()
  #calls: (object: string) => Calls<Replay>
  #receipts: ReturnType<typeof receipting>
  #handles: RunResults<Result>
  #host: OutlastHost<C, I, O>
  #preview: Previews<I, O> | undefined
  constructor(
    ctx: State,
    host: OutlastHost<C, I, O>,
    time: Clock | undefined = host.wire.CLOCK,
  ) {
    super(ctx, {
      report: (e, entry) => caught(e, { request: `outlast ${entry}` }),
      open: () =>
        Promise.resolve({
          works: {
            results: () => results.sweep(),
            preview: () =>
              ctx.storage.kv?.get(PREVIEWS)
                ? preparing().then((work) => work.work())
                : null,
          },
        }),
      alarm: { now: time?.now },
    })
    let store = storage(ctx.storage, vocab)
    let g = graph({ storage: store, vocab, provenance: false, clock: time })
    let results = runResults<KeptRun<Replay>>(
      g,
      (at) => this.clock.arm(at),
      time,
    )
    // A call that names no run key (`call` from a door before keys shared an
    // object, to the object it named for one) reads where that object kept
    // its unheard answer.
    let kept = (object: string): Keep =>
      !object ? this.keys : {
        get: (key) => this.keys.get(`${object}:${key}`),
        put: (key, value) => this.keys.put(`${object}:${key}`, value),
        delete: (key) => this.keys.delete(`${object}:${key}`),
      }
    this.#calls = (object) => {
      let calls = this.#runs.get(object)
      if (calls) return calls
      for (let [key, idle] of this.#runs) {
        if (idle.idle()) this.#runs.delete(key)
      }
      calls = outlasting(kept(object), results, {
        ...time,
        report: (e) => caught(e, { request: 'keep tool result' }),
      })
      this.#runs.set(object, calls)
      return calls
    }
    this.#receipts = receipting(
      runResults<Receipt>(g, (at) => this.clock.arm(at), time),
      (e) => caught(e, { request: 'keep outlast receipt' }),
      time?.now,
    )
    this.#handles = runResults<Result>(g, (at) => this.clock.arm(at), time)
    this.#host = host
    let preparing = async () => {
      if (this.#preview) return this.#preview
      let { name, build, failed, retry, passing } = await host.preview()
      return this.#preview ??= {
        name,
        ...jobs(
          ctx.storage.kv!,
          PREVIEWS,
          (at) => this.clock.arm(at),
          build,
          failed,
          retry,
          { time, keep: KEPT, limit: BUILDING, passing },
        ),
      }
    }
    this.#preparing = preparing
  }

  #preparing: () => Promise<Previews<I, O>>

  preparePreview(
    work: I,
    wait: number,
    after?: number,
  ): Promise<O | null> {
    return this.enter(
      'preparePreview',
      async () => {
        let jobs = await this.#preparing()
        return jobs.ask(jobs.name(work), work, wait, after)
      },
    )
  }

  invoke(object: string, key: string, asked: Asked): Promise<Heard> {
    let entered = Date.now()
    return this.enter(
      'invoke',
      () =>
        this.#receipts.ask(
          key,
          (attempt) => this.#invoke(object, asked, attempt, entered),
          (handle) =>
            this.#calls(object).recover(
              handle,
              asked.patience,
              (replay, changed) => this.#resume(replay, asked.who, changed),
            ),
        ),
    )
  }

  invokeOperator(object: string, key: string, asked: Asked): Promise<Heard> {
    return this.invoke(object, key, asked)
  }

  recoverOperator(object: string, key: string, asked: Asked): Promise<Heard> {
    return this.invoke(object, key, { ...asked, recover: true })
  }

  issue(handle: string, result: Result): Promise<void> {
    return this.enter(
      'issue',
      () => this.#handles.put(handleEid(handle), result, ISSUED),
    )
  }

  issued(handle: string): Promise<Result | undefined> {
    return this.enter('issued', () => this.#handles.get(handleEid(handle)))
  }

  effect(attempt: string): Promise<void> {
    return this.enter('effect', () => this.#receipts.effect(attempt))
  }

  #ran(asked: Asked, doing: (step: string) => void, options?: Options) {
    return ran(this.#host, this.#host.tool(asked.tool), asked, doing, options)
  }

  #script({ object, asked }: Replay): Run {
    return (doing, before) =>
      this.#receipts.within(
        before,
        (id) =>
          this.#ran(asked, doing, {
            script: { attempt: { object, id }, before },
          }),
      )
  }

  #invoke(
    object: string,
    asked: Asked,
    { before }: Attempt,
    entered?: number,
  ) {
    // No receipt of this call is kept, so its run began elsewhere or never.
    if (asked.recover) {
      let at = new Date().toISOString()
      return this.#ran(asked, () => {}, { recover: true, entered })
        .then((out): Heard => ({ ...out, asked: at }))
    }
    let replay = { object, asked }
    if (asked.tool == 'code_mode') {
      return this.#calls(object)(
        this.#script(replay),
        asked.patience,
        replay,
        before,
      )
    }
    let tool = this.#host.tool(asked.tool)
    let run: Run = (doing) => this.#ran(asked, doing, { entered })
    let mode = replaying(tool)
    if (mode == 'repeat') {
      return this.#calls(object)(run, asked.patience, replay)
    }
    if (mode == 'preparation') {
      return this.#calls(object)(
        (doing, beforeEffect) =>
          this.#ran(asked, doing, { beforeEffect, entered }),
        asked.patience,
        replay,
        before,
      )
    }
    // Identical arguments can join an older run. Reserve this request
    // before joining, so a lost reply cannot turn it into a fresh action.
    return this.#calls(object)(run, asked.patience, undefined, before)
  }

  #resume(
    replay: Replay,
    who: Asked['who'],
    changed: boolean,
  ): Run | undefined {
    // Admit the replay through the credential verified on this pickup.
    let asked = { ...replay.asked, who }
    if (asked.tool == 'code_mode') {
      return changed ? undefined : this.#script({ ...replay, asked })
    }
    let tool = this.#host.tool(asked.tool)
    let mode = replaying(tool)
    if (mode == 'repeat') return (doing) => this.#ran(asked, doing)
    if (mode == 'preparation' && !changed) {
      return (doing, beforeEffect) => this.#ran(asked, doing, { beforeEffect })
    }
    if (changed && tool?.recover) {
      return (doing) => this.#ran(asked, doing, { recover: true })
    }
  }

  /** A pickup of the run `object` keys, or a run of the tool there; a door
   * that names no key asks the calls of an object named for one run. */
  call(asked: Asked, object = ''): Promise<Heard> {
    let calls = this.#calls(object)
    return this.enter(
      'call',
      () =>
        asked.pickup
          ? calls.read(
            asked.pickup,
            asked.patience,
            asked.run,
            (replay, changed) => this.#resume(replay, asked.who, changed),
          )
          : calls((doing) => this.#ran(asked, doing), asked.patience),
    )
  }
}
