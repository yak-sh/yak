import type { Looking } from '@yaks/session/before'
import { mint } from '@yaks/graph/identity'
import { toolName } from '@yaks/graph/call'
import type { Reply } from '@yaks/tools'
import { shown } from '@yaks/tools/readable'
import { structured, toolEid } from '@yaks/tools/result'
import { batchIn, isData, reading } from '@yaks/tools/legible'
import { runner } from '@yaks/tools'
import { artifactTools } from './artifact_tools.ts'
import { skillRead } from './skills.ts'

import type { Blobs } from '@yaks/blob'
import type { Host } from '@yaks/host'
import { valueReaders } from './results.ts'
// What the agent can do here: run a program, and read and write its own graph.
//
// Both halves already exist — ./machine.ts declares the machine tools over
// whatever machine the host lends, @yaks/mcp declares the generic graph tools —
// and the only
// thing between them is a difference of format. A graph tool may declare its
// arguments as a Zod schema, which the MCP SDK takes; a model wants JSON
// Schema. So this file is one adapter: `graphTools` declares each
// tool with its arguments as JSON Schema and runs it as the body of the call
// the transcript already holds.
//
// One act is one call: the transcript's call and its result are the only record
// of it, kept by the session's runner. What a tool writes is written in the
// agent's name and not the runner's.
//
// The conversion is not written here. `inputSchemaOf` (@yaks/tools/schema) is
// what an MCP `tools/list` sends, with references inlined: a provider reads a
// tool's parameters on its own, without a document to resolve `$ref` against.
// That subpath loads no MCP SDK, so a session that serves nothing never pays
// for a server.

import { machines, type SessionMachines } from './session_machines.ts'
import type {
  Bundle,
  Comp,
  Entity,
  Graph,
  Tool as GraphTool,
} from '@yaks/graph'
import { core } from '@yaks/mcp/tools'
import { inputSchemaOf } from '@yaks/tools/schema'
import { argsOf } from '@yaks/graph'
import { words } from '@yaks/memory'
import { TEXT_LIMIT } from '@yaks/context'
import { workspaceTools } from '@yaks/machine/tools'
import { sessionHome, targetFor, type Workspaces } from '@yaks/machine/targets'
import {
  type ChildLimits,
  sessionTools,
  speaking,
  type Tool,
  type ToolContext,
  ToolError,
} from '@yaks/session'

/** The directory a session's calls are made in: its home's, where it has one. */
export let placeOf = async (
  g: Graph,
  session?: string,
): Promise<string | undefined> => {
  if (!session || !g.vocab.comp('home')) return
  let home = (await g.get([session], ['home']))[0]?.home as Comp | undefined
  if (home?.workspace) return (await targetFor(g, session, {})).cwd
  return typeof home?.cwd == 'string' ? home.cwd : undefined
}

let takesCwd = (t: GraphTool) =>
  !!(inputSchemaOf(t).properties as Comp | undefined)?.cwd

/** A call's arguments with the caller's directory where the tool takes a `cwd`
 * and was given none, as a command line fills its own. */
export let placed = (t: GraphTool, args: unknown, cwd?: string): Comp => {
  let said = (args ?? {}) as Comp
  return cwd && said.cwd == null && takesCwd(t) ? { ...said, cwd } : said
}

// The arguments a model is asked for: a `cwd` is never one it owes.
let asks = (t: GraphTool) => {
  let schema = inputSchemaOf(t)
  let required = schema.required as string[] | undefined
  return required?.includes('cwd')
    ? { ...schema, required: required.filter((name) => name != 'cwd') }
    : schema
}

/**
 * Graph tools as tools a model may call: the generic tier (`graph_apply`,
 * `graph_query`, `graph_show`, `graph_schema`) where `tools` names none, or
 * the ones it names (a host's plugins' own, `memory_around` among them). The
 * agent reads and writes the same graph its transcript lives in.
 */
export let graphTools = (
  g: Graph,
  opts: {
    actor?: Entity | null
    reply?: Reply
    /** how the host draws an answer's prose; absent, it is drawn here */
    readable?: Host['readable']
    tools?: GraphTool[]
  } = {},
): Tool[] => {
  let tier = opts.tools ??
    core({ vocab: g.vocab })
  // A runner: these calls are this agent's own, and `call()` runs them here.
  // Nothing sweeps a queue from inside an agent — a call somebody else wrote
  // is for whoever works the effects to notice, by handling the same rules.
  // What the host's own runner adds to a direct call's answer, this one adds
  // too, so the agent reads what any caller reads.
  let r = runner(g, {
    tools: tier,
    host: g,
    ...opts.reply ? { reply: opts.reply } : {},
  })
  // Prose is stored naming entities by eid (@yaks/graph `Prose`), and the
  // model reads each as the entity's id.
  let draw = opts.readable ?? shown(g)
  let read = reading(g)
  // The model reads the answer as Markdown, and the rows it was made from are
  // kept beside the words, where `result_query` and a script read them.
  let said = async (
    t: GraphTool,
    answer: Bundle[],
    args: unknown,
    source: string,
  ) => {
    let rows = await draw(answer)
    let text = await read(rows, args)
    if (!rows.some(isData)) return text
    // A batch's list of answers is kept under `result`, as rows are.
    let batch = rows.map(batchIn).find(Boolean)
    let kept = batch ? { result: batch } : structured(t, rows)
    return { text, with: { output: { source, value: kept } } }
  }
  return r.registry.list().map((t) => ({
    name: toolName(t),
    ...t.title ? { title: t.title } : {},
    ...t.step ? { step: t.step } : {},
    description: t.description,
    parameters: asks(t),
    ...t.readOnly ? { readOnly: true } : {},
    ...t.whole ? { whole: true } : {},
    // The transcript's own call is the record of this act, and the session's
    // runner answers it, so nothing is recorded here. What the tool writes is
    // signed as the session that asked: `by` the actor it works for and `via`
    // the session itself (@yaks/session `speaking`).
    run: async (args: Record<string, unknown>, ctx) => {
      let actor = ctx?.session
        ? await speaking(g, { entity: { eid: ctx.session } })
        : opts.actor
        ? { by: opts.actor.eid }
        : null
      let source = ctx?.call.entity.eid ?? mint()
      return await said(
        t,
        await r.inside({
          entity: { eid: source },
          // The directory is this run's alone. The stored call keeps the
          // arguments its model wrote, which are sent back to it.
          call: {
            to: toolEid(toolName(t)),
            args: takesCwd(t)
              ? placed(t, args, await placeOf(g, ctx?.session))
              : args ?? {},
          },
          ...(actor ? { $actor: actor } : {}),
        }),
        args,
        source,
      )
    },
  }))
}

// Whether words stand in a transcript line, however it was wrapped or quoted.
let flat = (s: unknown) => String(s ?? '').replace(/[\s>]+/g, ' ').trim()

/** What was said before about the lines a session's checkout has replaced
 * (@yaks/session ./before.ts), less what its model has in front of it. */
let priorTo = async (
  g: Graph,
  args: Comp,
  ctx: ToolContext,
  room: number,
  { meaning, report }: Pick<Looking, 'meaning' | 'report'>,
): Promise<string> => {
  let cwd = typeof args.cwd == 'string'
    ? args.cwd
    : await placeOf(g, ctx.session)
  if (!cwd) return ''
  let { beforeIn } = await import('@yaks/session/before')
  return await beforeIn(g, { meaning, report }).said(cwd, async () => {
    let entries = await ctx.entries()
    let cut = entries.findLastIndex((b) => b.checkpoint)
    let standing = entries.slice(cut + 1)
      .map((b) => flat((b.content as Comp | undefined)?.body)).join('\n')
    return {
      context: `${ctx.session} ${entries[cut]?.entity.eid ?? ''}`.trim(),
      holds: (said) => standing.includes(flat(words(said))),
      room,
    }
  })
}

/** The skill loader (./skills.ts `skillRead`) through the graph runner, so
 * each load is attributed to the session that asked. */
export let skillTools = (
  g: Graph,
  reply?: Reply,
  readable?: Host['readable'],
): Tool[] => graphTools(g, { reply, readable, tools: [skillRead] })

// The machine tools that can leave a checkout's files changed.
let CHANGES = new Set(['shell', 'write', 'wait'])

/** The machine, delegation, and the graph, with one wait for all three targets
 * and one stop for a process or a session.
 * react records every tool's wall-clock and projects it after output bounding;
 * these raw answers remain parseable JSON for non-model callers. */
export let harnessTools = (
  g: Graph,
  opts:
    & {
      cwd?: string
      /** where artifacts' bytes are kept (the harness's `artifacts`) */
      artifacts?: Blobs
      /** the root a task child's checkout is cut under */
      machines?: SessionMachines
      workspaces?: Workspaces
      /** what a direct graph tool call is owed beside its answer (the
       * harness's `reply`) */
      reply?: Reply
      /** how a graph tool's answer is drawn (the harness's `readable`) */
      readable?: Host['readable']
      /** ranks what was said before by its nearness to a change */
      meaning?: Looking['meaning']
      /** hears a failure to read what was said before */
      report?: (error: unknown) => unknown
    }
    & ChildLimits = {},
): Tool[] => {
  let binding = opts.machines ?? machines(g)
  let selected = opts.workspaces ?? {
    connect: () => {
      throw new Error('This host lends no workspace execution binding')
    },
  }
  let machine: Tool[] = workspaceTools(g, selected).map((tool) => {
    let fileOrCommand = ['shell', 'read', 'write'].includes(tool.name)
    let home = async (args: Comp, ctx?: ToolContext) => {
      if (!args.workspace && ctx && fileOrCommand) {
        await binding.home(ctx.session)
      }
    }
    return {
      ...tool,
      run: async (args, ctx) => {
        await home(args, ctx)
        let answer = await tool.run(args, ctx)
        if (!ctx || !CHANGES.has(tool.name)) return answer
        // An answer past TEXT_LIMIT is trimmed, so words that would take it
        // there wait for the next call.
        let room = TEXT_LIMIT -
          new TextEncoder().encode(String(answer)).length
        if (room <= 0) return answer
        // It only informs: the call is done, and its answer stands without it.
        let said = await priorTo(g, args, ctx, room, opts).catch(
          async (error) => {
            await opts.report?.(error)
            return ''
          },
        )
        return said ? `${answer}\n\n${said}` : answer
      },
    }
  })
  let session = sessionTools(g, { ...binding.limits, ...opts })
  let processWait = machine.find((t) => t.name == 'wait')!
  let childWait = session.find((t) => t.name == 'wait')!
  let wait: Tool = {
    name: 'wait',
    waits: true,
    defers: (call) =>
      (argsOf(call).process != null ? processWait : childWait).defers?.(call) ??
        false,
    description:
      'Wait for a process OR named child sessions OR tasks, with a timeout in milliseconds.',
    parameters: {
      type: 'object',
      properties: {
        process: { type: 'string' },
        children: { type: 'array', items: { type: 'string' }, minItems: 1 },
        tasks: { type: 'array', items: { type: 'string' }, minItems: 1 },
        timeout: { type: 'number' },
      },
    },
    run: (args, ctx) => {
      if (
        [args.children, args.process, args.tasks].filter((v) => v != null)
          .length != 1
      ) {
        throw new ToolError(
          'wait',
          'name exactly one of process, children, or tasks',
        )
      }
      return args.process != null
        ? processWait.run(args, ctx)
        : childWait.run(args, ctx)
    },
  }
  let processStop = machine.find((t) => t.name == 'stop')!
  let sessionStop = session.find((t) => t.name == 'stop')!
  let props = (t: Tool) => t.parameters.properties as Record<string, unknown>
  let stop: Tool = {
    name: 'stop',
    defers: (call) =>
      argsOf(call).process != null && (processStop.defers?.(call) ?? false),
    description:
      `Stop a process OR a session, such as a child you spawned. ${processStop.description} ${sessionStop.description}`,
    parameters: {
      type: 'object',
      properties: { ...props(processStop), ...props(sessionStop) },
    },
    run: (args, ctx) => {
      if ((args.process == null) == (args.session == null)) {
        throw new ToolError('stop', 'name exactly one of process or session')
      }
      return (args.process != null ? processStop : sessionStop).run(args, ctx)
    },
  }
  let merged = [wait, stop]
  return [
    ...machine.map((t) => merged.find((m) => m.name == t.name) ?? t),
    ...session.filter((t) => !merged.some((m) => m.name == t.name)),
    {
      name: 'session_home',
      description:
        'Set a session default workspace without moving files or stopping commands. Omitting cwd clears the previous directory.',
      parameters: {
        type: 'object',
        properties: {
          session: { type: 'string' },
          workspace: { type: 'string' },
          cwd: { type: 'string' },
        },
        required: ['session', 'workspace'],
      },
      run: async (args) => {
        await sessionHome(
          g,
          String(args.session),
          String(args.workspace),
          args.cwd == null ? undefined : String(args.cwd),
        )
        return 'Session home updated'
      },
    },
    ...artifactTools(g, opts),
    ...graphTools(g, { reply: opts.reply, readable: opts.readable }).filter((
      t,
    ) => t.name != 'session_home'),
    ...valueReaders(g),
  ]
}
