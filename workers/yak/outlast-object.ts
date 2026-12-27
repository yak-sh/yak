// The object a call that outlasts its caller runs in (@yaks/connector/outlasted-call, index.ts
// `Outlast`): one per caller, tool and target. It runs the tool as the door
// would, as the person and through the credential the door verified, with
// the directory opened afresh as @yaks/connector/connector-door opens it.
import { CallError } from '@yaks/tools/errors'
import { graph, mint } from '@yaks/graph'
import { storage } from '@yaks/durable-object/store'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab, pick } from '@yaks/vocab/runtime'
import { Durable, type State } from '@yaks/durable-object/object'
import { type Jobs, jobs } from '@yaks/durable-object'
import type { PreparedPreview, PreviewWork } from '@yaks/release/preview'
import type { Clock } from '@yaks/fp'
import { evicted } from '@yaks/durable-object/resets'
import { answered, looks, running } from './agent.ts'
import { previewJob } from '@yaks/release/preview'
import { caught, toolTags } from '@yaks/workerd/defects'
import { copyOf } from '@yaks/directory/directory-copy'
import * as dirPart from './directory.ts'
import { directory } from './directory.ts'
import { bound, type Env } from './env.ts'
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
  runResults,
} from '@yaks/tools/outlast'
import { clock } from '@yaks/workerd/timing'
import type { ScriptRun } from '@yaks/connector/code-tools'
import type { Asked } from '@yaks/connector/outlasted-call'
import type { Ctx, Tool } from './tool.ts'
import { TOOLS } from './tools.ts'
import { followsApp, type Target } from '@yaks/feedback/session'
import { rememberApp } from '@yaks/connector/person-wire'
import { followed } from './app-following.ts'

let toolNamed = (name: string) => TOOLS.find((tool) => tool.name == name)

let replaying = (tool: Tool | undefined) =>
  tool?.outlasts?.resumable
    ? 'preparation'
    : tool && !tool.openWorld && (tool.readOnly || tool.idempotent)
    ? 'repeat'
    : undefined

type Options = {
  script?: ScriptRun
  beforeEffect?: () => Promise<void>
  recover?: boolean
  /** When the object took the call, so the time its receipt and run
   * records took before the run is a stage (`outlast_entered`). */
  entered?: number
}

let ran = async (
  env: Env,
  t: Tool | undefined,
  asked: Asked,
  doing: (step: string) => void,
  options: Options = {},
): Promise<Ended> => {
  if (!t && asked.tool != 'code_mode') {
    return { refused: { code: 'missing', text: `no tool ${asked.tool}` } }
  }
  let { space, spaceEid } = asked.who ?? {}
  let open = () =>
    directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      copy: copyOf(env),
      time: env.CLOCK,
    })
  let reopen = () => {
    let dir = open()
    return space || spaceEid ? narrowed(dir, space ?? undefined, spaceEid) : dir
  }
  let c = clock()
  if (options.entered != null) {
    c.include(`outlast_entered;dur=${Date.now() - options.entered}`)
  }
  let ctx: Ctx = {
    env: asked.who?.commerceRestricted
      ? { ...env, commerceRestricted: true }
      : env,
    dir: reopen(),
    reopen,
    person: asked.person,
    doing,
    beforeEffect: options.beforeEffect,
    clock: c,
    ...asked.who ? { who: asked.who } : {},
    ...asked.talk ? { talk: asked.talk } : {},
  }
  // Followed here, where the tool enters its app: the door that took the call
  // never does.
  if (asked.work) followed(ctx, asked.work)
  let app: Omit<Target, 'at'> | undefined
  if (followsApp(asked.tool)) {
    ctx.activityApp = (at) => app = { app: at.eid, space: at.space }
  }
  try {
    let said = await c.counting(async () => {
      if (asked.operator) {
        let opening = c.since()
        let { space: eid, administrative, local } = asked.operator
        let { operatorContext } = await import('./operator-context.ts')
        let home = await open().at(eid)
        if (!home || home.trashed) {
          throw new CallError('missing', 'The Operator’s space is gone.')
        }
        let { dir, reopen } = await operatorContext(
          env,
          { person: asked.person, administrative },
          home,
          open,
          undefined,
          local,
        )
        Object.assign(ctx, { dir, reopen, surface: 'operator' })
        opening('operator_context')
      }
      if (t) {
        if (!options.recover) {
          let out = await running(ctx, t)(asked.args, asked.call)
          let lacks = await ctx.following?.settled(asked.tool)
          return lacks
            ? [...out, { entity: { eid: '$said' }, content: { body: lacks } }]
            : out
        }
        let invocation = { ...ctx, call: asked.call }
        let out = await t.recover?.(invocation, asked.args)
        if (!out) throw Error('An interrupted tool run has no recorded result.')
        return await answered(
          invocation,
          out,
          asked.call,
          looks(t, asked.args),
        )
      }
      let { scripted } = await import('./agent-code.ts')
      return await scripted(ctx, {
        entity: { eid: asked.call ?? mint() },
        call: { args: asked.args },
        $actor: {
          by: asked.person,
          ...asked.who?.instrument ? { via: asked.who.instrument } : {},
        },
      }, options.script)
    })
    let context = app && { ...app, at: env.CLOCK?.now() ?? Date.now() }
    if (context && asked.mcpSession) {
      await rememberApp(env, asked.person, asked.mcpSession, context)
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

// An app's preview jobs, by the state each builds (@yaks/release/preview
// `previewJob`), kept under this key.
let PREVIEWS = 'preview-jobs'
type Previews = Jobs<PreviewWork, PreparedPreview>

/** The invocation host keeps issued handles in a private graph. It is one
 * per caller, tool and target (@yaks/connector/outlast-home `homeOf`), and each run key
 * it is asked under (`object`, the caller's arguments) has calls of its own:
 * the run they join, and the answer of one nobody heard. An app's preview
 * jobs share one too (@yaks/release/preview `previewHome`). */
export class Outlast extends Durable {
  #runs = new Map<string, Calls<Replay>>()
  #calls: (object: string) => Calls<Replay>
  #receipts: ReturnType<typeof receipting>
  #env: Env
  #tool: (name: string) => Tool | undefined
  #preview: Previews | undefined
  constructor(
    ctx: State,
    env: Env,
    time: Clock | undefined = env.CLOCK,
    tool: (name: string) => Tool | undefined = toolNamed,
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
    this.#env = env
    this.#tool = tool
    let preparing = async () => {
      if (this.#preview) return this.#preview
      let [{ buildPreview }, { failedPreview, retryPreview }] = await Promise
        .all([import('./preview.ts'), import('@yaks/release/app-preview')])
      return this.#preview ??= jobs(
        ctx.storage.kv!,
        PREVIEWS,
        (at) => this.clock.arm(at),
        (input) => buildPreview(env, input),
        failedPreview,
        retryPreview,
        { time, keep: KEPT },
      )
    }
    this.#preparing = preparing
  }

  #preparing: () => Promise<Previews>

  preparePreview(
    work: PreviewWork,
    wait: number,
    after?: number,
  ): Promise<PreparedPreview | null> {
    return this.enter(
      'preparePreview',
      async () =>
        (await this.#preparing()).ask(previewJob(work), work, wait, after),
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

  effect(attempt: string): Promise<void> {
    return this.enter('effect', () => this.#receipts.effect(attempt))
  }

  #ran(asked: Asked, doing: (step: string) => void, options?: Options) {
    return ran(this.#env, this.#tool(asked.tool), asked, doing, options)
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
    let replay = { object, asked }
    if (asked.tool == 'code_mode') {
      return this.#calls(object)(
        this.#script(replay),
        asked.patience,
        replay,
        before,
      )
    }
    let tool = this.#tool(asked.tool)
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
    let tool = this.#tool(asked.tool)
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
