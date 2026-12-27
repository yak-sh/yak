import { listing, type Options } from '@yaks/mcp'
import { registry, runner, valueIn } from '@yaks/tools'
import {
  definition,
  HOSTED_LIMITS,
  type Options as Coding,
  tool as codeMode,
} from '@yaks/code-mode'
import { connected, reaching, searching } from './agent.ts'
import { inReach, picked } from './declared.ts'
import { type Reach, writeSpace } from './reach.ts'
import { offeredBy } from '@yaks/connector/listings'
import type { Listing } from '@yaks/platform/routes'
import { stripping } from '@yaks/esbuild/app-compiler'
import { ledger } from './ledger.ts'
import { argsOf, type Bundle } from '@yaks/graph'
import { toolName } from '@yaks/graph/call'
import {
  apart,
  APP,
  type Args,
  type Ctx,
  inApp,
  inSpace,
  reporter,
  SPACE,
} from './tool.ts'
import { refuse, str } from '@yaks/tools/arguments'
import { type ResultHost, resultStore, resultTools } from './result-tools.ts'
import type { Graph, NamedTool, Tool } from '@yaks/graph'
import { outlasted, type ScriptRun } from './outlast.ts'
import { runKey } from './outlast-home.ts'
import { connectedTools } from './connected-mcp.ts'
import { admitted, hearing } from './refusals.ts'
import { opened, ran, storeIn } from '@yaks/code-mode/repl-rows'
import { graphOver } from '@yaks/operator/operator-graph'
import { builderOf } from './build-door.ts'
import type { Answer, Called, Timed } from '@yaks/code-mode'
import { clock } from '@yaks/workerd/timing'
import { sharing } from '@yaks/workerd/shared'
import { ambient, routed } from '@yaks/workerd/hops'
import { META_STORE } from './directory.ts'
import { url } from '@yaks/platform/host'
import { type Env, hasScriptBrowser } from './env.ts'

// The puppeteer a script's browser runs (puppeteer-asset.ts), read from this
// version's assets once per isolate, and only by a script that browses.
let modules = new WeakMap<Env['ASSETS'], string>()
let puppeteer = (env: Env) =>
  sharing(modules, env.ASSETS, async () => {
    let r = await env.ASSETS.fetch(new Request(url(env, '/_puppeteer.js')))
    if (r.ok) return await r.text()
    await r.body?.cancel()
    throw new Error(`script puppeteer ${r.status}`)
  })
// Whether a script here may launch a browser.
let browsing = (env: Env) => !!env.LOADER && hasScriptBrowser(env)
// Both agent doors offer short executions over the connector's tools. Nested
// calls read the caller's reach, and read it anew once the request writes to
// the directory, so an app just made or deployed is in it.
// A host that narrows a turn once it heard words it cannot vouch for says
// which nested answers brought them (`hears`), by its direct calls' rule,
// and a host that confirms some calls first keeps them out of scripts
// (`unscripted`, @yaks/operator/operator-approval-policy), so they are only
// ever called direct.
export let coded = <T extends Options>(
  opts: T & Pick<Coding, 'hears'> & {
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
  },
  ctx: Ctx,
  local?: ResultHost,
  remote: Tool[] | (() => Promise<Tool[]>) = [],
) => {
  let { own } = opts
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
  let tools = [...listing(opts), ...resultTools(ctx, local)]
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
  let asking = ambient(), read = routed(META_STORE)
  let held: ReturnType<typeof admitting> | undefined
  // A script's runner over `graph`, its tools those `over` lists.
  let admitting = (now: Ctx, over: Options, graph: Graph) => {
    let catalog = registry([{
      name: 'yaks',
      tools: [...appTools(listing(over)), ...resultTools(now, local)],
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
  let reached = (args: Args, now: Ctx) => {
    if (
      !opts.reach || read == null || ambient() != asking ||
      routed(META_STORE) != read || typeof args.app != 'string' || ctx.need
    ) return
    let space = typeof args.space == 'string' ? args.space : undefined
    let found = picked(opts.reach, space ? `${space}/${args.app}` : args.app)
      .filter((r) => r.who.role && !r.who.guest)
    if (found.length != 1) return
    now.activityApp?.(found[0].app)
    return found[0]
  }
  // Where a script's `/apps/<app>/<path>` leads. An app of that slug keeps the
  // path as it stands, so a folder of it is never taken for an app; else a
  // space of that slug makes the next segment its app, as `<space>/<app>` does
  // in a tool's arguments. The app the script selected goes by the name it was
  // selected by, so its draft follows it. `app_files` admits the caller.
  let mounting = (
    files: { space?: string; app?: string },
    selected?: { app: { eid: string } } | null,
  ) => {
    let seen = opts.reach && Promise.resolve(opts.reach)
    let find = (reach: Reach[], app: string, path: string) => {
      if (
        reach.some((r) =>
          r.app.slug == app && (!files.space || r.space.slug == files.space)
        )
      ) return { app, path }
      let [next, ...rest] = path.split('/')
      if (
        !/^[a-z0-9][a-z0-9-]*$/.test(next) ||
        !reach.some((r) => r.space.slug == app)
      ) return
      let [row] = picked(reach, `${app}/${next}`)
      return {
        app: files.app && row && row.app.eid == selected?.app.eid
          ? files.app
          : `${app}/${next}`,
        path: rest.join('/'),
      }
    }
    return async (app: string, path: string) => {
      if (app == files.app) return { app, path }
      let known = seen
      let found = known && find(await known, app, path)
      if (found) return found
      // A miss may be an app or a space made since the reach was read. Reads
      // that miss together share one.
      if (seen == known) {
        let read = inReach({ ...ctx, dir: ctx.reopen?.(true) ?? ctx.dir })
        seen = read
        read.catch(() => seen == read && (seen = undefined))
      }
      return find(await seen!, app, path) ?? { app, path }
    }
  }
  let offered = async (args: Args, call: string, timed?: Timed) => {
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
      ? reached(args, runCtx) ?? await inApp(runCtx, args)
      : null
    let caller = at
      ? { app: at.app.eid, level: at.who.role, person: ctx.person }
      : undefined
    let evaluate = ctx.env.CODE_MODE ?? unavailable
    let spaced = async () => at?.space ?? (await inSpace(runCtx, args)).space
    let retry = opts.scriptRun
    if (args.repl != null) await retry?.before()
    let repl = await replOf(args, spaced, at?.app.eid)
    let tool = codeMode(
      scripts(),
      scriptRunner(),
      async (modules, bridge, signal) => {
        // The host's work before the script runs is `prepare`, not the
        // script's command: its space for the bill, and a browser's retry.
        let paying = ctx.env.LOADER ? await bridge.prepare(spaced) : undefined
        if ('puppeteer.js' in modules) {
          await bridge.prepare(async () => await retry?.before())
        }
        return await evaluate(modules, bridge, signal, {
          caller,
          bill: paying
            ? {
              space: paying,
              person: ctx.person,
              call: retry?.attempt.id ?? call,
            }
            : undefined,
          ...repl ? { repl: repl.eid } : {},
          ...retry && !repl ? { attempt: retry.attempt } : {},
        })
      },
      ctx.env.ESBUILD ? stripping(ctx.env) : unavailable,
      {
        files,
        mount: mounting(files, at),
        limits: HOSTED_LIMITS,
        ...browsing(ctx.env) ? { browser: () => puppeteer(ctx.env) } : {},
        clock: ctx.env.CLOCK,
        report: opts.report,
        refused: opts.refused,
        beforeCall: (set, tool) => {
          if (set != 'yaks' || !tool.readOnly || tool.openWorld) {
            return retry?.before()
          }
        },
        current: async (fileApp) => {
          let drafting = files.draft == 'new' && fileApp &&
            fileApp == files.app
          // A budget reservation writes to the directory before the first
          // bridge call, but changes no permissions. Only a write that could
          // change the reach makes the script read it again (bug bdf40021).
          if (
            !drafting && read != null && ambient() == asking &&
            routed(META_STORE) == read
          ) {
            return held ??= admitting(ctx, opts, opts.graph)
          }
          let now = {
            ...ctx,
            dir: ctx.reopen?.(true) ?? ctx.dir,
            ...drafting ? { fileDraftCall: call } : {},
          }
          let reach = await inReach(now)
          let graph = await reaching(now, reach)
          let current = Array.isArray(opts.core)
            ? connected(now, reach, graph)
            : { graph, search: searching(now, reach) }
          return admitting(now, { ...opts, ...current }, graph)
        },
        // Keep the runner until a write could change routes or permissions
        // (an app made, a grant, a release).
        standing: (writes) => routed(META_STORE) ?? `${writes} writes`,
        kept: resultStore(ctx, args, local),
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
          let began = ctx.env.CLOCK?.now() ?? Date.now()
          await ran(repl.operator, repl.eid, String(args.script), value, {
            person: ctx.person!,
            now: began,
          })
          timed?.stage('repl', (ctx.env.CLOCK?.now() ?? Date.now()) - began)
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
      throw refuse('arguments', 'A REPL runs a script; pass script with repl.')
    }
    if (!ctx.env.REPLS || !ctx.person) {
      throw refuse('unavailable', 'REPLs are unavailable here')
    }
    // An Operator's turn holds its own store (`local`): a REPL in its space
    // is a row written there, never a round trip out of its object and back.
    let { eid: space } = await spaced()
    let operator = local?.space == space
      ? storeIn(local.graph)
      : graphOver(builderOf(ctx.env, space))
    let eid = await opened(operator, args.repl, {
      person: ctx.person,
      app,
      now: ctx.env.CLOCK?.now() ?? Date.now(),
    })
    return { eid, operator }
  }
  let yaks = { name: 'yaks', tools: [...appTools(tools), ...own?.tools ?? []] }
  let described = definition([yaks, { name: 'mcp', tools: remoteTools }], {
    files: {},
    limits: HOSTED_LIMITS,
    ...browsing(ctx.env) ? { browser: () => puppeteer(ctx.env) } : {},
  })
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
        ...ctx.env.REPLS
          ? {
            repl: str(
              'Run the script as a cell of a REPL: "new" starts one, and the answer\'s repl is its id for the next cell. A cell\'s top-level let, const and var values carry to the next cell when structured clone can copy them (the answer lists dropped names), function and class declarations carry as source, and storage.sql and storage.kv are its SQLite database. /tmp lasts one cell. A REPL ends an hour after its last cell. Omit for a fresh run.',
            ),
          }
          : {},
      },
    },
    run: async (call, graph, signal) => {
      let args = argsOf(call)
      if (
        args.script !== undefined && ctx.outlast && ctx.env.OUTLAST &&
        ctx.env.SESSION_SECRET
      ) {
        return await outlasted(
          ctx.env.OUTLAST,
          runKey(ctx.person, 'code_mode', call.entity.eid),
          {
            tool: 'code_mode',
            call: call.entity.eid,
            args,
            person: ctx.person,
            who: ctx.who,
            ...(ctx.talk ? { talk: ctx.talk } : {}),
          },
          'The script is still running.',
          ctx.env.SESSION_SECRET,
          ctx.clock?.include,
          ctx.env.CLOCK,
        )
      }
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
        let begun = (ctx.env.CLOCK?.now() ?? Date.now()) - made
        if (begun > 0) timed?.stage('begun', begun)
      }
      try {
        let open = async () => {
          if (typeof remote == 'function') {
            let catalog = scripts()
            remoteTools = await remote()
            catalog.replace('mcp', remoteTools)
          }
          return await offered(args, call.entity.eid, timed)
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
    },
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

/** Reopen an outlasting connector script with the same actor and tool scope. */
export let scripted = async (
  ctx: Ctx,
  call: Bundle,
  scriptRun?: ScriptRun,
) => {
  let reach = await inReach(ctx)
  let graph = await reaching(ctx, reach)
  let { registry } = coded(
    {
      ...connected(ctx, reach, graph),
      calls: ledger(graph),
      report: reporter(ctx),
      refused: hearing(ctx.env, admitted(ctx)),
      scriptRun,
    },
    ctx,
    undefined,
    () => connectedTools(ctx),
  )
  let answer = await registry.get('code_mode')!.run(call, graph)
  let result = valueIn(answer)
  if (result && JSON.stringify(result.value ?? null).length > 256 * 1024) {
    result.value = await resultStore(ctx, argsOf(call)).keep(result.value, call)
  }
  return answer
}
