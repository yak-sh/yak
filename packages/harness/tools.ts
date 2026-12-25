import { derivedEid, mint } from '@yaks/graph/identity'
import { toolName } from '@yaks/graph/call'
import type { Reply } from '@yaks/tools'
import { shown } from '@yaks/tools/readable'
import { answerOf, faultOf, toolEid, worded } from '@yaks/tools/result'
import { Interrupted } from '@yaks/tools/errors'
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
// tool with its arguments as JSON Schema, writes a call entity for each call
// and records what it returned.
//
// The model never calls a tool function directly here either. A call is an
// entity attributed to the session that asked for it, so what the tool writes
// is written in the agent's name and not the runner's, and the transcript's own
// record of the call is the same entity @yaks/tools' runner answered.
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
import { effectResult, requestEffect } from '@yaks/effects/invocation'
import { argsOf, who } from '@yaks/graph'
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

// A graph call that failed, thrown again as what it was, so the session's own
// runner records it as that rather than as words it answered: a refusal keeps
// its code, interrupted work stays interrupted, and a defect is a defect.
let failure = (fault: Bundle): Error => {
  let words = String((fault.content as Comp | undefined)?.body ?? '')
  let refusal = fault.refusal as Comp | undefined
  let exception = fault.exception as Comp | undefined
  if (refusal) return new ToolError(String(refusal.code), words)
  if (!exception) return new Interrupted(words)
  return Object.assign(new Error(String(exception.value ?? words)), {
    name: String(exception.type ?? 'Error'),
  })
}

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
  let said = async (answer: Bundle[]) => worded(await draw(answer), Infinity)
  return r.registry.list().map((t) => ({
    name: toolName(t),
    ...t.title ? { title: t.title } : {},
    ...t.step ? { step: t.step } : {},
    description: t.description,
    parameters: asks(t),
    ...t.readOnly ? { readOnly: true } : {},
    ...t.whole ? { whole: true } : {},
    // A call, signed as the session that asked: `by` the actor it works for
    // and `via` the session itself (@yaks/session `speaking`), so the runner
    // lands what the function answered in that actor's name.
    run: async (args: Record<string, unknown>, call) => {
      let actor = call?.session
        ? await speaking(g, { entity: { eid: call.session } })
        : opts.actor
        ? { by: opts.actor.eid }
        : null
      await r.ensure()
      let id = call?.call
        ? derivedEid(`harness graph tool ${call.call.entity.eid}`)
        : mint()
      let landed = await r.call({
        entity: { eid: id },
        call: {
          to: toolEid(toolName(t)),
          args: takesCwd(t)
            ? placed(t, args, await placeOf(g, call?.session))
            : args ?? {},
        },
        ...(actor ? { $actor: actor } : {}),
      })
      let fault = faultOf(landed, id)
      if (fault) throw failure(fault)
      return await said(answerOf(landed, id))
    },
    recover: async (_, ctx) => {
      let id = derivedEid(`harness graph tool ${ctx.call.entity.eid}`)
      let [call] = await g.get([id])
      if (!call) return undefined
      let answer = await r.interruptCall(
        id,
        'Graph tool execution was interrupted. Its write may have landed; ' +
          'inspect the graph before repeating it.',
      )
      return await said(answerOf(answer, id))
    },
  }))
}

/** The skill loader (./skills.ts `skillRead`) through the graph runner, so
 * each load is attributed to the session that asked. */
export let skillTools = (
  g: Graph,
  reply?: Reply,
  readable?: Host['readable'],
): Tool[] => graphTools(g, { reply, readable, tools: [skillRead] })

let workspaceAnswer = (answer: Bundle): string => {
  if (answer.refusal || answer.exception) throw failure(answer)
  let body = (answer.content as Comp | undefined)?.body
  // An empty file reads as ''. No words at all is an answer lost on the way.
  if (typeof body != 'string') {
    throw new Error(
      'The workspace gave no answer. The operation may have run; inspect its ' +
        'effects before repeating it.',
    )
  }
  return body
}

let workspaceCall = (call: Bundle) =>
  derivedEid('workspace effect|' + call.entity.eid)

/** Keep a session tool's transcript interface over a durable operation. */
export let workspaceTool = (
  g: Graph,
  tool: Tool,
  target: (
    args: Comp,
    ctx: ToolContext,
  ) => Promise<Comp>,
): Tool => {
  let requested = async (call: Bundle) => {
    let [request] = await g.get([workspaceCall(call)], ['call'])
    return !!request?.call
  }
  let asked = (
    ctx: ToolContext,
    args: Comp | (() => Promise<Comp>),
  ) =>
    requestEffect(g, tool.name, args, {
      id: workspaceCall(ctx.call),
      source: ctx.call.entity.eid,
      actor: who(ctx.call),
      signal: ctx.signal,
      defer: ctx.deferred,
    })
  return {
    ...tool,
    defers: (call) => !call.execution || requested(call),
    run: async (args, ctx) =>
      ctx
        ? workspaceAnswer(await asked(ctx, () => target(args, ctx)))
        : await tool.run(args, ctx),
    ...tool.recover
      ? {
        recover: async (args: Comp, ctx: ToolContext) => {
          let [answer] = await g.get([effectResult(workspaceCall(ctx.call))])
          if (answer?.result) return workspaceAnswer(answer)
          if (!await requested(ctx.call)) return await tool.recover!(args, ctx)
          return workspaceAnswer(await asked(ctx, args))
        },
      }
      : {},
  }
}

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
      workspaceEffects?: boolean
      /** what a direct graph tool call is owed beside its answer (the
       * harness's `reply`) */
      reply?: Reply
      /** how a graph tool's answer is drawn (the harness's `readable`) */
      readable?: Host['readable']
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
    return opts.workspaceEffects
      ? workspaceTool(g, tool, async (args, ctx) => {
        await home(args, ctx)
        return fileOrCommand
          ? { ...args, ...await targetFor(g, ctx.session, args) }
          : args
      })
      : {
        ...tool,
        run: async (args, ctx) => {
          await home(args, ctx)
          return tool.run(args, ctx)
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
