// One of the platform's own tools, called for one person: the run, its answer
// as bundles, and what is unseen in the space it worked in. A host lends the
// caller's standing, the news, and the object that finishes a long call.
import type { ConnectorTool } from './connector-roster.ts'
import { fileOperation, writesFiles } from './file-operation.ts'
import type { Bundle, Eid, Tool } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { ToolDefinition } from '@yaks/vocab/tools'
import { readsThread } from '@yaks/feedback/hosted'
import { followsApp, type Target } from '@yaks/feedback/session'
import { unseenBlock } from '@yaks/tracker/unseen'
import { type Clock, clock } from '@yaks/workerd/timing'
import { routed } from '@yaks/workerd/hops'
import { background, caught } from '@yaks/workerd/defects'
import { doing } from '@yaks/workerd/waits'
import type { Answer } from '@yaks/platform/app-answer'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import { PLATFORM_STORE as META_STORE } from '@yaks/platform/names'
import type { App, Space } from '@yaks/platform/directory-types'
import { apex, type Host, hosted } from '@yaks/platform/host'

/** One caller, as a call reads them. */
export type Calling = {
  env: Host & { CLOCK?: { now: () => number } }
  dir: Pick<Directory, 'role'>
  person: string
  /** the invocation this is */
  call?: string
  clock?: Clock
  /** a fresh view of the directory, where the caller's can be renewed */
  reopen?: unknown
  /** where the call was admitted, and the directory write it was read at */
  entered?: {
    space: Space
    who: Who
    apps: App[] | null
    routed: number | undefined
  }
  mcpSession?: string
  telling?: (words: string, space: Space) => Promise<void>
  /** hears each app the call read or wrote */
  activityApp?: (app: App) => void
  /** hears the stages a call named */
  staged?: (call: string, stages: string) => void
}

/** What a host lends the calls. */
export type CallingHost<C> = {
  /** the caller's seat in a space, read again */
  reacquire: (ctx: C, space: Space) => Promise<{ space: Space; who: Who }>
  /** the breaks not yet told in a space, marked told */
  serve: (
    ctx: C,
    space: Space,
    who: Who,
    apps?: () => Promise<App[]>,
  ) => Promise<Parameters<typeof unseenBlock>[0]>
  /** the month's ceiling, where the space nears it */
  ceiling: (ctx: C, space: Space, apps?: Promise<App[]>) => Promise<string>
  /** what the platform changed that bears on the space's apps */
  news: (ctx: C, space: Space) => Promise<string>
  /** keep the app a session last worked on */
  remember: (ctx: C, session: string, target: Target) => Promise<void>
  /** whether a call to the tool, asked again under its own id, hears the run
   * it already started rather than starting another */
  rejoins?: (ctx: C, tool: ConnectorTool<C>) => boolean
  /** run a call that may outlast its caller where it can finish, or nothing
   * where it runs in place */
  outlast: (
    ctx: C,
    tool: ConnectorTool<C>,
    args: Record<string, unknown>,
    o: {
      call?: Eid
      session?: string
      remember?: (target: Target) => Promise<void>
      /** asked again by a caller that restarted: say how the run ended, and
       * start none */
      recover?: boolean
    },
  ) => Promise<Bundle[]> | undefined
}

/** The calls over one host. */
export type Calls<C> = {
  answered: (
    ctx: C,
    out: Answer,
    call?: Eid,
    lookup?: boolean,
  ) => Promise<Bundle[]>
  running: (
    ctx: C,
    t: ConnectorTool<C>,
  ) => (args: Record<string, unknown>, call?: Eid) => Promise<Bundle[]>
  sugared: (ctx: C, t: ConnectorTool<C>) => Tool
}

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

/** Whether a call of `t` only looks: every call of a `readOnly` tool, an
 * app_files call that writes nothing, and a feedback call that reads a thread.
 * A look-up's answer leaves the space's news for a write, and reading that news
 * costs a seat and a tracker read. One a restart cut off is run again. */
export let looks = (
  t: Pick<ToolDefinition, 'name' | 'readOnly'>,
  args: Record<string, unknown>,
): boolean =>
  !!t.readOnly ||
  t.name == 'app_files' && !writesFiles(fileOperation(args)) ||
  t.name == 'feedback' && readsThread(args)

// What one of the platform's tools says about itself: the same for every
// caller of one deployment, so it is built once per tool per apex and not on
// every call — the Zod its input becomes was a tenth of what a call cost.
type Description = Omit<Tool, 'run' | 'recover'>

/** Call tools over what a host lends. */
export let callsOf = <C extends Calling>(host: CallingHost<C>): Calls<C> => {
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
   * door before (./connector-door.ts `call`) and rides on the tool now, because the door no
   * longer knows what a space is.
   *
   * Only a call that writes carries it. Serving the block marks each break
   * `notified` and the space told, and a look-up (`looks`) changes nothing a
   * person would notice — so it leaves the news where it is, for the next
   * write or `app_errors` to say, and spends no seat or tracker read on it.
   */
  let answered = async (
    ctx: C,
    out: Answer,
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
          () => host.reacquire(ctx, seat),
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
          await host.serve(ctx, space, who, roster ? () => roster : undefined),
        )
      }),
      riding('ceiling', () => host.ceiling(ctx, space, roster)),
      riding('news', () => host.news(ctx, space)),
    ])).join('')
    if (space && news.trim() && ctx.telling) {
      let at = space
      background(
        ctx.telling(news, at).catch((e) => {
          caught(e, { request: 'reply transcript', space: at.slug })
        }),
      )
    }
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

  /**
   * One of the platform's own tools, called: the tool, then what is unseen in
   * the space it worked in, as the connector runs it ({@link sugared}).
   */
  let running =
    (ctx: C, t: ConnectorTool<C>, recover = false) =>
    (args: Record<string, unknown>, call?: Eid) => {
      doing(t.name)
      let invocation = { ...ctx, ...(call ? { call } : {}) }
      let session = followsApp(t.name) ? ctx.mcpSession : undefined
      let remember = session
        ? (target: Target) => host.remember(ctx, session, target)
        : undefined
      let outlasting = host.outlast(ctx, t, args, {
        call,
        session,
        remember,
        ...recover ? { recover } : {},
      })
      if (outlasting) return outlasting
      // A run in place reports its stages the way an outlasting one's
      // Server-Timing does: a door that keeps no stopwatch of its own lends it
      // one, so a slow deploy's turn part says it was the compile or the upload,
      // and a slow answer that it was the news riding on it.
      let { staged } = ctx
      let own = call && staged && !ctx.clock ? clock() : undefined
      let timed = own ? { ...invocation, clock: own } : invocation
      let target: Omit<Target, 'at'> | undefined
      if (remember) {
        let hearing: Calling = timed
        hearing.activityApp = (app) => {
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

  let described = new WeakMap<ConnectorTool<C>, Map<string, Description>>()

  let said = (t: ConnectorTool<C>, env: Host): Description => {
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
  let sugared = (ctx: C, t: ConnectorTool<C>): Tool => {
    let rejoins = !!t.outlasts?.resumable && !!host.rejoins?.(ctx, t)
    return {
      ...said(t, ctx.env),
      // The runner hands a tool the call and the graph; what a platform verb
      // reads is its arguments, which the runner has already checked, and the
      // call it is answering.
      run: (call) => running(ctx, t)(argsOf(call), call.entity.eid),
      // A caller that restarted under a resumable call asks for it again: the
      // object that outlasted the caller answers with the run it kept. A tool
      // that recovers itself does so there too, never here, where its run may
      // still be going in the object (an app_deploy's recovery lifts the
      // fence of the release it takes for dead). An idempotent tool is asked as
      // a new call is, so a run lost with its object starts again there.
      ...rejoins
        ? {
          recover: (call) =>
            running(ctx, t, !!t.recover && !t.idempotent)(
              argsOf(call),
              call.entity.eid,
            ),
        }
        : {
          // A tool that can write may still have been asked only to look, and
          // a look is safe to run again. Any other call's outcome is unknown
          // unless the tool can say it.
          recover: async (call) => {
            let args = argsOf(call), id = call.entity.eid
            if (looks(t, args)) return await running(ctx, t)(args, id)
            let invocation = { ...ctx, call: id }
            let out = await t.recover?.(invocation, args)
            return out ? await answered(invocation, out, id) : []
          },
        },
    }
  }

  return { answered, running, sugared }
}
