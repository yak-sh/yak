// code_mode over a connector's tools: a script's nested calls reach the same
// tools a direct call does, as the same caller. The host lends the caller's
// reach and admission, where results and REPLs are kept, and what runs a script.
import { argsOf, type Bundle } from '@yaks/graph'
import type { Graph, NamedTool, Tool } from '@yaks/graph'
import { toolName } from '@yaks/graph/call'
import type { ResultHost, ResultStore } from '@yaks/context/result-scope'
import {
  type Answer,
  type Called,
  definition,
  HOSTED_LIMITS,
  type Options as ScriptOptions,
  type Strip,
  type Timed,
  tool as codeMode,
} from '@yaks/code-mode'
import { opened, ran, type ReplStore, storeIn } from '@yaks/code-mode/repl-rows'
import { again, began, changing, marking } from '@yaks/code-mode/script-runs'
import type {
  CodeEvaluate,
  ScriptAttempt,
  ScriptBill,
} from '@yaks/code-mode/worker-loader'
import type { Clock as Time } from '@yaks/fp'
import { type Admission, type Admitting, apart } from '@yaks/identity/admission'
import { listing, type Options } from '@yaks/mcp'
import * as AIM from '@yaks/platform/aim'
import type { Space } from '@yaks/platform/directory-types'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Listing } from '@yaks/platform/routes'
import type { Composition } from '@yaks/store/store-composition'
import { type Reach, writeSpace } from '@yaks/store/store-reach'
import {
  type Registry,
  registry,
  type Runner,
  runner,
  valueIn,
} from '@yaks/tools'
import { refuse, str } from '@yaks/tools/arguments'
import { ambient, routed } from '@yaks/workerd/hops'
import { type Clock, clock } from '@yaks/workerd/timing'
import { ledger } from './call-ledger.ts'
import { picked } from './command-pool.ts'
import { fileOperation } from './file-operation.ts'
import { offeredBy } from './listings.ts'

type Args = Record<string, unknown>

let SPACE = str(AIM.SPACE)
let APP = str(AIM.APP)

/** Where an outlasting script records that it is about to change state. */
export type ScriptRun = { attempt: ScriptAttempt; before(): Promise<void> }

// Whether a nested call only reads. app_files reads and writes by its `op`:
// it is open to the world for its downloads alone, and a new draft is opened
// by whatever names it first.
let reads = (set: string, tool: Tool, args: Args): boolean =>
  set == 'yaks' &&
  (toolName(tool) == 'app_files'
    ? args.draft != 'new' &&
      ['list', 'read', 'history'].includes(fileOperation(args))
    : !!tool.readOnly && !tool.openWorld)

// The cut-off scripts being run again here, by call: two recoveries of one
// call share its one run.
let rerunning = new Map<string, Promise<Bundle[]>>()

/** The caller scripts run for. */
export type CodeCtx = Admitting & {
  /** the script whose file mount opens one draft across its calls */
  fileDraftCall?: string
  /** the request's stopwatch, where its door keeps one */
  clock?: Clock
  /** hears the stages a run reported, where no stopwatch is kept */
  staged?: (call: string, stages: string) => void
  /** hears the nested calls a script made */
  called?: (call: string, nested: Called[]) => void
}

/** What a host lends the scripts of its callers. */
export type CodeHost<C extends CodeCtx> =
  & Pick<Composition<C>, 'connected' | 'reaching' | 'searching'>
  & Pick<Admission<C>, 'inApp' | 'inSpace'>
  & {
    /** every app the caller reads */
    inReach: (ctx: C) => Promise<Reach[]>
    /** where the caller's results are kept */
    results: (ctx: C, args?: Args, local?: ResultHost) => ResultStore
    resultTools: (ctx: C, local?: ResultHost) => Tool[]
    /** the tools of the caller's own MCP servers */
    connectedTools: (ctx: C) => Promise<Tool[]>
    /** runs a script's modules, where this host can */
    evaluate: (
      ctx: C,
    ) =>
      | CodeEvaluate<
        ScriptBill & { space: Space; person: string; label?: string }
      >
      | undefined
    /** whether a script's run is billed to its space */
    billed: (ctx: C) => boolean
    strip: (ctx: C) => Strip | undefined
    /** puppeteer's module, where a script may launch a browser */
    browser: (ctx: C) => (() => Promise<string>) | undefined
    /** a space's REPLs, where this host runs them */
    repls: (ctx: C) => ((space: string) => ReplStore) | undefined
    /** runs the call where it can outlast its caller, if it should be */
    outlasting: (
      ctx: C,
      call: Bundle,
      args: Args,
    ) => Promise<Bundle[]> | undefined
    time: (ctx: C) => Time | undefined
    report: (ctx: C) => Options['report']
    refused: (ctx: C) => Options['refused']
  }

/** What a door says about the scripts its caller runs. */
export type Coding = Pick<ScriptOptions, 'hears'> & {
  /** The tools this caller keeps in its own graph, under their usual names.
   * Those in `self` share their names with the apps' tools: a call that
   * says `self` runs the caller's own, over its own graph, and `property`
   * is how scripts are told of the argument. */
  own?: {
    tools: NamedTool[]
    graph: Graph
    calls: Graph
    self?: { tools: NamedTool[]; property: Record<string, unknown> }
  }
  /** The tools a script may not call, though a direct call may. */
  unscripted?: Set<string>
  /** What the directory listing this door serves leaves out. */
  limits?: Listing
  scriptRun?: ScriptRun
  /** The caller's reach as this request already read it (an Operator's
   * step reads it once): a script naming an app it holds is admitted from
   * it, with no directory trip, until the request writes there. */
  reach?: Reach[]
}

/** A door's options with code_mode among its tools. */
export type Coded<T> = T & Coding & { registry: Registry; runner: Runner }

/** code_mode as a host's doors offer it. */
export type CodeTools<C> = {
  coded: <T extends Options>(
    opts: T & Coding,
    ctx: C,
    local?: ResultHost,
    remote?: Tool[] | (() => Promise<Tool[]>),
  ) => Coded<T>
  /** Reopen an outlasting connector script with the same actor and tool
   * scope. */
  scripted: (
    ctx: C,
    call: Bundle,
    scriptRun?: ScriptRun,
  ) => Promise<Bundle[]>
}

// Both agent doors offer short executions over the connector's tools. Nested
// calls read the caller's reach, and read it anew once the request writes to
// the directory, so an app just made or deployed is in it.
// A host that narrows a turn once it heard words it cannot vouch for says
// which nested answers brought them (`hears`), by its direct calls' rule,
// and a host that confirms some calls first keeps them out of scripts
// (`unscripted`, @yaks/operator/operator-approval-policy), so they are only
// ever called direct.
export let codeTools = <C extends CodeCtx>(host: CodeHost<C>): CodeTools<C> => {
  let coded = <T extends Options>(
    opts: T & Coding,
    ctx: C,
    local?: ResultHost,
    remote: Tool[] | (() => Promise<Tool[]>) = [],
  ): Coded<T> => {
    let { own } = opts
    let now = () => host.time(ctx)?.now() ?? Date.now()
    let browsing = () => {
      let browser = host.browser(ctx)
      return browser ? { browser } : {}
    }
    let names = new Set(own?.tools.map((t) => t.name))
    let selves = new Map(own?.self?.tools.map((t) => [t.name, t]))
    // `tool` declared with `more` arguments, which its own run never sees.
    let choosing = (tool: Tool, more: Record<string, unknown>): Tool => {
      let schema = tool.inputSchema ?? { type: 'object' }
      return {
        ...tool,
        inputSchema: {
          ...schema,
          properties: { ...schema.properties as object | undefined, ...more },
        },
        run: (call, ...rest) => {
          let args = Object.fromEntries(
            Object.entries(argsOf(call)).filter(([key]) => !(key in more)),
          )
          return tool.run(
            { ...call, call: { ...call.call as object, args } },
            ...rest,
          )
        },
      }
    }
    let kept = (all: Tool[]) => opts.limits ? offeredBy(opts.limits, all) : all
    let scriptable = (tools: Tool[]) =>
      kept(tools).filter((t) =>
        !names.has(t.name!) && !opts.unscripted?.has(toolName(t))
      )
    let appTools = (tools: Tool[]) =>
      scriptable(tools).map((t) =>
        selves.has(t.name!) ? choosing(t, { self: own!.self!.property }) : t
      )
    let tools = [...listing(opts), ...host.resultTools(ctx, local)]
    let remoteTools = typeof remote == 'function' ? [] : remote
    let codeCatalog: ReturnType<typeof registry> | undefined
    let codeRun: ReturnType<typeof runner> | undefined
    let ownRun: ReturnType<typeof runner> | undefined
    let selfRun: ReturnType<typeof runner> | undefined
    let ownRunner = () =>
      own && (ownRun ??= runner(own.calls, {
        tools: own.tools,
        host: own.graph,
        report: opts.report,
        refused: opts.refused,
      }))
    // The caller's own side of each tool both hold. It is described as the
    // apps' is, being one tool row, and passes over the space and app that
    // narrow a read of the apps. What it writes is marked as data, so all of it
    // lands through the caller's graph, which refuses rows they may not reach,
    // and only the call's record goes to `calls`.
    let selfTools = () =>
      scriptable(tools).flatMap((t) => {
        let ours = selves.get(t.name!)
        if (!ours) return []
        let tool = choosing(ours, {
          self: own!.self!.property,
          space: SPACE,
          app: APP,
        })
        return [{
          ...tool,
          description: t.description,
          revision: t.revision,
          run: async (...input: Parameters<Tool['run']>) => {
            let made = await tool.run(...input)
            return ours.readOnly
              ? made
              : made.map((b) => ({ ...b, [writeSpace]: undefined }))
          },
        }]
      })
    let selfRunner = () =>
      own?.self && (selfRun ??= runner(ledger(own.graph, own.calls), {
        tools: selfTools(),
        host: own.graph,
        report: opts.report,
        refused: opts.refused,
      }))
    let scriptRunner = () =>
      codeRun ??= runner(opts.calls ?? opts.graph, {
        tools: scripts(),
        host: opts.graph,
        report: opts.report,
        refused: opts.refused,
      })
    let unavailable = () => {
      throw refuse('unavailable', 'code mode is unavailable on this kernel')
    }
    // The request the caller read the reach `opts` is built over, and where it
    // stood then in its directory routes (`current`).
    let asking = ambient(), read = routed(PLATFORM_STORE)
    let held: ReturnType<typeof admitting> | undefined
    // A script's runner over `graph`, its tools those `over` lists.
    let admitting = (now: C, over: Options, graph: Graph) => {
      let catalog = registry([{
        name: 'yaks',
        tools: [...appTools(listing(over)), ...host.resultTools(now, local)],
      }, { name: 'mcp', tools: remoteTools }])
      let apps = runner(ledger(graph, opts.calls), {
        tools: catalog,
        host: graph,
        report: opts.report,
        refused: opts.refused,
      })
      return {
        admit: (call: Bundle) =>
          (argsOf(call).self ? selfRunner()?.admit(call) : undefined) ??
            ownRunner()?.admit(call) ?? apps.admit(call),
      }
    }
    // The app a script names, from the reach the request already read, while
    // it has written nothing to the directory since (as `current` keeps its
    // runner): a cold directory and copy read of the same space and app held a
    // script's open for 3.7 s (bug bdf40021). Only a seat's standing is taken,
    // as `inApp` admits neither a visitor nor a guest; anything else is asked.
    let reached = (args: Args, now: C) => {
      if (
        !opts.reach || read == null || ambient() != asking ||
        routed(PLATFORM_STORE) != read || typeof args.app != 'string' ||
        ctx.need
      ) return
      let space = typeof args.space == 'string' ? args.space : undefined
      let found = picked(opts.reach, space ? `${space}/${args.app}` : args.app)
        .filter((r) => r.who.role && !r.who.guest)
      if (found.length != 1) return
      now.activityApp?.(found[0].app)
      return found[0]
    }
    // Where a script's `/apps/<app>/<path>` leads. `<space>/<app>` in full is that
    // app where the script selected it, or where the two share a slug. Otherwise
    // an app of the first name keeps the path as it stands, so a folder of it is
    // not taken for another app; else a space of that name makes the next segment
    // its app, as `<space>/<app>` does in a tool's arguments. The app the script
    // selected goes by the name it was selected by, so its draft follows it.
    // `app_files` admits the caller.
    let mounting = (
      files: { space?: string; app?: string },
      selected?: { app: { eid: string } } | null,
    ) => {
      let seen = opts.reach && Promise.resolve(opts.reach)
      let find = (reach: Reach[], app: string, path: string) => {
        let [next, ...rest] = path.split('/')
        let spaced = /^[a-z0-9][a-z0-9-]*$/.test(next) &&
          reach.some((r) => r.space.slug == app)
        let [row] = spaced ? picked(reach, `${app}/${next}`) : []
        let chosen = !!files.app && !!row && row.app.eid == selected?.app.eid
        let doubled = !!row && next == app &&
          (!files.space || files.space == app)
        if (
          !(chosen && app != files.app) && !doubled &&
          reach.some((r) =>
            r.app.slug == app && (!files.space || r.space.slug == files.space)
          )
        ) return { app, path }
        if (!spaced) return
        return {
          app: chosen ? files.app! : `${app}/${next}`,
          path: rest.join('/'),
        }
      }
      return async (app: string, path: string) => {
        if (app == files.app && path.split('/')[0] != app) return { app, path }
        let known = seen
        let found = known && find(await known, app, path)
        if (found) return found
        // A miss may be an app or a space made since the reach was read. Reads
        // that miss together share one.
        if (seen == known) {
          let read = host.inReach({
            ...ctx,
            dir: ctx.reopen?.(true) ?? ctx.dir,
          })
          seen = read
          read.catch(() => seen == read && (seen = undefined))
        }
        return find(await seen!, app, path) ?? { app, path }
      }
    }
    // Where a call held in the caller's own store records its script's
    // attempts, so one a restart cut off can be run again (`recover`).
    let runs = local && { store: storeIn(local.graph), by: local.space }
    let attempted = (call: string, id: string): ScriptRun => {
      let marked: Promise<void> | undefined
      return {
        attempt: { object: call, id, space: local!.space },
        before: () => marked ??= changing(runs!, call, id, now()),
      }
    }
    let offered = async (
      args: Args,
      call: string,
      timed?: Timed,
      attempt?: string,
    ) => {
      apart(args)
      let { app, space, draft } = args
      let files = {
        space: typeof space == 'string' ? space : undefined,
        app: typeof app == 'string' ? app : undefined,
        draft: typeof draft == 'string' ? draft : undefined,
      }
      if (draft != null && !files.app) {
        throw refuse('arguments', 'Choose an app to open a specific draft.')
      }
      let runCtx = { ...ctx }
      let at = args.script !== undefined && app != null
        ? reached(args, runCtx) ?? await host.inApp(runCtx, args)
        : null
      let caller = at
        ? { app: at.app.eid, level: at.who.role, person: ctx.person }
        : undefined
      let evaluate = host.evaluate(ctx) ?? unavailable
      let spaced = async () =>
        at?.space ?? (await host.inSpace(runCtx, args)).space
      let retry = opts.scriptRun ??
        (attempt ? attempted(call, attempt) : undefined)
      let marked = false
      let mark = (what: string) => {
        if (retry && !marked) marking(call, what)
        marked = true
        return retry?.before()
      }
      if (args.repl != null) await mark('repl')
      let repl = await replOf(args, spaced, at?.app.eid)
      let tool = codeMode(
        scripts(),
        scriptRunner(),
        async (modules, bridge, signal) => {
          // The host's work before the script runs is `prepare`, not the
          // script's command: its space for the bill. A script is given a
          // browser for naming the word alone, so the host's `ScriptBrowser`
          // (@yaks/code-mode/script-worker) marks it once it is launched.
          let paying = host.billed(ctx)
            ? await bridge.prepare(spaced)
            : undefined
          return await evaluate(modules, bridge, signal, {
            caller,
            // A script that computes would stop the object running this call,
            // and every other call it has out, until it is done (T-12900).
            apart: true,
            bill: paying
              ? {
                space: paying,
                person: ctx.person,
                call: retry?.attempt.id ?? call,
                label: at ? `code_mode in ${at.app.slug}` : 'code_mode',
              }
              : undefined,
            ...repl ? { repl: repl.eid } : {},
            ...retry && !repl ? { attempt: retry.attempt } : {},
          })
        },
        host.strip(ctx) ?? unavailable,
        {
          files,
          mount: mounting(files, at),
          limits: HOSTED_LIMITS,
          ...browsing(),
          clock: host.time(ctx),
          report: opts.report,
          refused: opts.refused,
          beforeCall: (set, tool, args) =>
            reads(set, tool, args)
              ? undefined
              : mark(`${set}.${toolName(tool)}`),
          current: async (fileApp) => {
            let drafting = files.draft == 'new' && fileApp &&
              fileApp == files.app
            // A budget reservation writes to the directory before the first
            // bridge call, but changes no permissions. Only a write that could
            // change the reach makes the script read it again (bug bdf40021).
            if (
              !drafting && read != null && ambient() == asking &&
              routed(PLATFORM_STORE) == read
            ) {
              return held ??= admitting(ctx, opts, opts.graph)
            }
            let now = {
              ...ctx,
              dir: ctx.reopen?.(true) ?? ctx.dir,
              ...drafting ? { fileDraftCall: call } : {},
            }
            let reach = await host.inReach(now)
            let graph = await host.reaching(now, reach)
            let current = Array.isArray(opts.core)
              ? host.connected(now, reach, graph)
              : { graph, search: host.searching(now, reach) }
            return admitting(now, { ...opts, ...current }, graph)
          },
          // Keep the runner until a write could change routes or permissions
          // (an app made, a grant, a release).
          standing: (writes) => routed(PLATFORM_STORE) ?? `${writes} writes`,
          kept: host.results(ctx, args, local),
          hears: opts.hears,
          ...repl ? { repl: repl.eid } : {},
          ...timed ? { timed } : {},
        },
      )
      if (!repl || args.script === undefined) return tool
      return {
        ...tool,
        run: async (asked, graph, signal) => {
          let answer = await tool.run(asked, graph, signal)
          let value = valueIn(answer) as Answer | undefined
          if (value) {
            // The cell's record is a write of its own, named `repl` so the
            // run's time is not left unnamed (bug bdf400215b).
            let began = now()
            await ran(repl.operator, repl.eid, String(args.script), value, {
              person: ctx.person!,
              now: began,
            })
            timed?.stage('repl', now() - began)
          }
          return answer
        },
      } satisfies Tool
    }
    // The REPL a script asks to run in (@yaks/code-mode/repl-rows): its rows are its space's.
    let replOf = async (
      args: Args,
      spaced: () => Promise<{ eid: string }>,
      app?: string,
    ) => {
      if (args.repl == null) return
      if (typeof args.repl != 'string' || !args.repl) {
        throw refuse('arguments', 'repl takes "new" or a REPL id')
      }
      if (args.script === undefined) {
        throw refuse(
          'arguments',
          'A REPL runs a script; pass script with repl.',
        )
      }
      let repls = host.repls(ctx)
      if (!repls || !ctx.person) {
        throw refuse('unavailable', 'REPLs are unavailable here')
      }
      // An Operator's turn holds its own store (`local`): a REPL in its space
      // is a row written there, never a round trip out of its object and back.
      let { eid: space } = await spaced()
      let operator = local?.space == space ? storeIn(local.graph) : repls(space)
      let eid = await opened(operator, args.repl, {
        person: ctx.person,
        app,
        now: now(),
      })
      return { eid, operator }
    }
    let yaks = {
      name: 'yaks',
      tools: [...appTools(tools), ...own?.tools ?? []],
    }
    let described = definition([yaks, { name: 'mcp', tools: remoteTools }], {
      files: {},
      limits: HOSTED_LIMITS,
      ...browsing(),
    })
    let running = async (
      call: Bundle,
      graph: Graph,
      signal?: AbortSignal,
      attempt?: string,
    ) => {
      let args = argsOf(call)
      // Where the run's time went, on the door's stopwatch, or on one lent
      // for the Operator's turn part (agent.ts `running`): a slow script
      // says whether it was the compile, the nested calls or finding them.
      let lent = !ctx.clock && ctx.staged ? clock() : undefined
      let watch = ctx.clock ?? lent
      let nested: Called[] = []
      let timed: Timed | undefined = watch && {
        stage: (name, ms) => watch.include(`${name};dur=${ms}`),
        call: (c) => nested.push(c),
      }
      // How long after the call was made its run here began: the time its
      // caller's wrappers, or other work holding the object, kept it from
      // starting (bug bdf40021: 2.3 s of a 2.6 s call passed before this
      // run, with `open` at 0 ms).
      let made = Date.parse(
        String((call.created as { at?: unknown } | undefined)?.at ?? ''),
      )
      if (Number.isFinite(made)) {
        let begun = now() - made
        if (begun > 0) timed?.stage('begun', begun)
      }
      try {
        let open = async () => {
          if (typeof remote == 'function') {
            let catalog = scripts()
            remoteTools = await remote()
            catalog.replace('mcp', remoteTools)
          }
          return await offered(args, call.entity.eid, timed, attempt)
        }
        let tool = await (watch ? watch.time('open', open) : open())
        // The run itself, beside the open: a slow turn part whose stages
        // leave time unnamed says by `run` whether it went inside the
        // script's run or around it, in the caller's wrappers (bug bdf40021:
        // 2.3 s of a 2.6 s call named by no stage).
        let run = async () => await tool.run(call, graph, signal)
        return await (watch ? watch.time('run', run) : run())
      } finally {
        if (lent) ctx.staged?.(call.entity.eid, lent.stages())
        if (nested.length) ctx.called?.(call.entity.eid, nested)
      }
    }
    let code: Tool = {
      ...described,
      inputSchema: {
        ...described.inputSchema,
        properties: {
          ...described.inputSchema.properties,
          space: SPACE,
          app: {
            ...APP,
            description: 'An app slug for connection sentinels and the draft.',
          },
          draft: str(
            'An open draft id from app_files or app_list. Omit for this ' +
              'conversation’s draft, else live files. "new" opens a separate ' +
              'draft from live on the first file write.',
          ),
          ...host.repls(ctx)
            ? {
              repl: str(
                'Run the script as a cell of a REPL: "new" starts one, and the answer\'s repl is its id for the next cell. A cell\'s top-level let, const and var values carry to the next cell when structured clone can copy them and they fit together in 2 MB (the answer lists dropped names), function and class declarations carry as source, and storage.sql and storage.kv are its SQLite database. /tmp lasts one cell. A REPL ends an hour after its last cell. Omit for a fresh run.',
              ),
            }
            : {},
        },
      },
      run: async (call, graph, signal) => {
        let args = argsOf(call)
        let outlasting = args.script !== undefined &&
          host.outlasting(ctx, call, args)
        if (outlasting) return await outlasting
        let attempt = runs && args.script !== undefined
          ? await began(runs, call.entity.eid)
          : undefined
        return await running(call, graph, signal, attempt)
      },
      // A script a restart cut off is run again, once, where it had only read.
      ...runs && {
        recover: async (call, graph, signal) => {
          let id = call.entity.eid
          let going = rerunning.get(id)
          if (going) return await going
          let run = (async () => {
            if (argsOf(call).script === undefined) {
              return await running(call, graph, signal)
            }
            let attempt = await again(
              runs,
              id,
              (why) => console.info('yak script not rerun', { call: id, why }),
            )
            return attempt ? await running(call, graph, signal, attempt) : []
          })().finally(() => rerunning.delete(id))
          rerunning.set(id, run)
          return await run
        },
      } satisfies Pick<Tool, 'recover'>,
    }
    let scripts = () =>
      codeCatalog ??= registry([
        yaks,
        { name: 'mcp', tools: remoteTools },
        { name: 'code', tools: [code] },
      ])
    let catalog = registry([
      { name: 'yaks', tools: kept(tools) },
      { name: 'code', tools: kept([code]) },
    ])
    let run = runner(opts.calls ?? opts.graph, {
      tools: catalog,
      host: opts.graph,
      report: opts.report,
      refused: opts.refused,
    })
    return { ...opts, registry: catalog, runner: run }
  }

  let scripted = async (
    ctx: C,
    call: Bundle,
    scriptRun?: ScriptRun,
  ) => {
    let reach = await host.inReach(ctx)
    let graph = await host.reaching(ctx, reach)
    let { registry } = coded(
      {
        ...host.connected(ctx, reach, graph),
        calls: ledger(graph),
        report: host.report(ctx),
        refused: host.refused(ctx),
        scriptRun,
      },
      ctx,
      undefined,
      () => host.connectedTools(ctx),
    )
    let answer = await registry.get('code_mode')!.run(call, graph)
    let result = valueIn(answer)
    if (result && JSON.stringify(result.value ?? null).length > 256 * 1024) {
      result.value = await host.results(ctx, argsOf(call)).keep(
        result.value,
        call,
      )
    }
    return answer
  }

  return { coded, scripted }
}
