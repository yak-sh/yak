// File-and-command verbs over workspace targets; timeout never disposes a command.
import type { EffectAnswer } from '@yaks/effects/invocation'
import type { Bundle } from '@yaks/graph'

/** Structural tool interface, independent of a transcript runner. */
export type ToolContext = {
  session: string
  call: Bundle
  signal?: AbortSignal
}
export type Tool = {
  name: string
  description: string
  parameters: Record<string, unknown>
  run: (
    args: Record<string, unknown>,
    ctx?: ToolContext,
  ) => Promise<string> | string
  recover?: (
    args: Record<string, unknown>,
    ctx: ToolContext,
  ) => Promise<string | undefined> | string | undefined
  /** A call to it is the model waiting: a transcript starts no turn for it
   * while it runs (@yaks/session `PATIENCE`). */
  waits?: boolean
  /** This call can be put down unanswered and run again by another worker. */
  defers?: (call: Bundle) => boolean | Promise<boolean>
}
import { type Comp, type Graph, Refused } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import {
  byWorkspace,
  processWorkspace,
  targetFor,
  type Workspaces,
} from './targets.ts'
import { line } from '@yaks/query'

import type { Machine, Proc } from './mod.ts'
import { settle } from './workspace.ts'
import { CallError } from '@yaks/tools/errors'

/** How the machine tools behave, all optional. */
export type MachineOpts = {
  /** The session a command speaks for when a host calls outside its runner. */
  session?: string
  /** The durable invocation when a host calls outside a session runner. */
  call?: string
  /** aborts when whoever is waiting goes away, as a call's own signal does: a
   * host's effects worker leaving the pool (@yaks/effects `Attempt.leaving`) */
  signal?: AbortSignal
  /** how long `shell` waits for its command before answering the process id
   * instead (ms, default 5000); a `timeout` argument overrides it per call */
  budget?: number
  /** how long `stop` gives SIGTERM before SIGKILL (ms, default 2000) */
  grace?: number
  /** how long past its timeout a `shell` or `wait` call still waits for the
   * machine, or the graph that records it, to answer before it ends with an
   * error (ms, default 60000): neither one, once it stops answering, holds a
   * call open */
  slack?: number
  /** how many lines of output an answer carries (default all) */
  lines?: number
  /** where every command starts, and what a relative file path is read from */
  cwd?: (ctx?: ToolContext) => string | undefined | Promise<string | undefined>
}

/** The time a deadline is kept by. */
type Clock = {
  now: () => number
  /** runs `callback` once `ms` have passed; answers its cancel */
  after: (ms: number, callback: () => void) => () => void
}
let real: Clock = {
  now: () => performance.now(),
  after: (ms, callback) => {
    let timer = setTimeout(callback, ms)
    return () => clearTimeout(timer)
  },
}

// How long `shell` waits for its command unless told otherwise (ms).
let BUDGET = 5000

// How long past its timeout a call waits for the machine to answer (ms).
let SLACK = 60_000

// The longest a deadline sleeps at once (ms).
let SLICE = 1000

/** `work`, or past `ms` an error saying what `said` says. The work goes on
 * unheard; the call has its answer.
 *
 * Only time this thread could have heard an answer counts. A thread held for a
 * minute (a synchronous write on a stalled disk) comes free with its timers
 * due and the answers still unread behind them, so the wait is kept in slices:
 * a hold costs one slice however long it was, and the wait never ends on a
 * slice that ran late. */
export let within = async <T>(
  work: Promise<T>,
  ms: number,
  said: () => string,
  { now, after }: Clock = real,
): Promise<T> => {
  let cancel = () => {}
  let late = new Promise<never>((_, reject) => {
    let wait = (left: number) => {
      let slice = Math.min(SLICE, Math.max(0, left)), due = now() + slice
      cancel = after(slice, () => {
        let held = now() - due >= SLICE
        if (left > slice) wait(left - slice)
        else if (held) wait(SLICE)
        else reject(new Error(said()))
      })
    }
    wait(ms)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    cancel()
  }
}

// Worded without "timeout" so the runner reports it (@yaks/tools `actionable`):
// a machine that stops answering is a defect, not a transient. So is a graph
// that does, and `recording` says what the call was waiting on it for.
let unanswered = (
  what: string,
  ms: number,
  slack: number,
  recording?: string,
) =>
  recording
    ? `The graph stopped answering: ${what} was given ${ms}ms and was still ` +
      `waiting ${slack}ms after that on ${recording}. The command may still ` +
      'start, or have run; inspect it before repeating it.'
    : `The machine stopped answering: ${what} was given ${ms}ms and nothing ` +
      `came back ${slack}ms after that. It may still be running; inspect it ` +
      'with wait or stop before repeating it.'

/** Whether a path names its own root.
 *
 * ```ts
 * import { assert } from '@std/assert'
 * assert(rooted('/etc/hosts') && rooted('C:\\tmp') && !rooted('src/lib.rs'))
 * ```
 */
export let rooted = (path: string): boolean => /^(\/|[A-Za-z]:[\\/])/.test(path)

let under = (dir: string | undefined, path: string) =>
  dir == null || rooted(path) ? path : `${dir.replace(/\/+$/, '')}/${path}`

let code = (c: number | null) =>
  c == null ? 'exited, code unknown' : `exited ${c}`

// What a path that is not a file names instead (`Stat`).
let SAID = {
  missing: 'nothing is there',
  dangling: 'it is a link to nothing',
  directory: 'it is a directory',
  other: 'it is not a regular file',
}

let pid = (p: Proc) => p.pid ? ` (pid ${p.pid})` : ''

let str = (description: string) => ({ type: 'string', description })
let os = (description: string) => ({
  ...str(description),
  pattern: '^[^\\u0000]*$',
})

/** A machine tool without its machine: what a door lists before it has one
 * to run it on. */
export type MachineTool = Omit<Tool, 'run'>

/** The machine tools' declarations: `shell`, `wait`, `stop`, `read` and
 * `write`. */
export let machineDeclared = (o: MachineOpts = {}): MachineTool[] => [{
  name: 'shell',
  description:
    'Run a shell command. A command still running when the timeout passes ' +
    'keeps running as a process: the result gives its id, and wait or stop ' +
    'accepts that id. Wait on it once, as long as the work takes, rather ' +
    'than sleeping in a new command to look again: every call sends your ' +
    'whole context.',
  parameters: {
    type: 'object',
    properties: {
      command: os('the command line, run by bash'),
      timeout: {
        type: 'number',
        description: `milliseconds to wait for it (default ${
          o.budget ?? BUDGET
        })`,
      },
    },
    required: ['command'],
  },
}, {
  name: 'wait',
  waits: true,
  description:
    'Wait for a process to exit. Returns its exit code and output, ' +
    'or reports that it is still running when the timeout ' +
    'passes. Give a test run or a build the minutes it needs in one wait.',
  parameters: {
    type: 'object',
    properties: {
      process: str('the process id'),
      timeout: {
        type: 'number',
        description: 'milliseconds to wait (default 60000)',
      },
    },
    required: ['process'],
  },
}, {
  name: 'stop',
  description:
    'Stop a process: SIGTERM, then SIGKILL if it is still running after ' +
    'the grace period. Returns its exit code.',
  parameters: {
    type: 'object',
    properties: {
      process: str('the process id'),
      grace: {
        type: 'number',
        description: 'milliseconds between the two signals (default 2000)',
      },
    },
    required: ['process'],
  },
}, {
  name: 'read',
  description: 'Read a text file.',
  parameters: {
    type: 'object',
    properties: {
      path: os('the file, from the working directory unless rooted'),
    },
    required: ['path'],
  },
}, {
  name: 'write',
  description:
    'Write a text file, replacing whatever the path held and making its ' +
    'directory if there is none.',
  parameters: {
    type: 'object',
    properties: {
      path: os('the file, from the working directory unless rooted'),
      content: str('the whole text of the file'),
    },
    required: ['path', 'content'],
  },
}]

/**
 * The machine tools over a machine.
 *
 * A command that finishes within its timeout answers its code and output; one
 * that does not answers its process id, still running, for `wait` and `stop`
 * to name.
 */
export let machineTools = (
  source: Machine | ((ctx?: ToolContext) => Promise<Machine>),
  o: MachineOpts = {},
): Tool[] => {
  if (typeof source == 'function') {
    return machineDeclared(o).map((declaration) => ({
      ...declaration,
      run: async (args, ctx) => {
        let tool = machineTools(await source(ctx), o).find((t) =>
          t.name == declaration.name
        )!
        return tool.run(args, ctx)
      },
      ...declaration.name == 'shell'
        ? {
          recover: async (args, ctx) =>
            machineTools(await source(ctx), o)
              .find((t) => t.name == 'shell')!.recover!(args, ctx),
        }
        : {},
    }))
  }
  let m = source
  let runs = machineOperations(m, o)
  let lines = o.lines ?? Number.MAX_SAFE_INTEGER
  let recover = async (_args: Record<string, unknown>, ctx?: ToolContext) => {
    let call = ctx?.call.entity.eid ?? o.call
    return await shellReceipt(m, call, lines) ??
      'Shell execution has no process receipt; inspect before retrying.'
  }
  return machineDeclared(o).map((d) => ({
    ...d,
    run: async (args, ctx) => (await runs[d.name](args, ctx)).body ?? '',
    ...d.name == 'shell' ? { recover } : {},
  }))
}

let processValue = (id: string, p: Proc): Comp => ({
  process: id,
  ...p.pid == null ? {} : { pid: p.pid },
  ...p.exit ? { exit: p.exit } : {},
})

/** File and process operations over one workspace. */
export let machineOperations = (
  m: Machine,
  o: MachineOpts = {},
): Record<
  string,
  (
    args: Record<string, unknown>,
    ctx?: ToolContext,
  ) => Promise<EffectAnswer>
> => {
  let lines = o.lines ?? Number.MAX_SAFE_INTEGER
  let slack = o.slack ?? SLACK
  let here = async (ctx?: ToolContext) => await o.cwd?.(ctx)
  // A wait ends when its caller goes; the command goes on, and its receipt.
  let leaving = (ctx?: ToolContext) => ctx?.signal ?? o.signal

  let told = async (id: string, head: string, p: Proc) => ({
    body: [head, ...await m.tail(id, lines)].join('\n'),
    value: processValue(id, p),
  })

  return {
    shell: async (args, ctx) => {
      let ms = Number(args.timeout ?? o.budget ?? BUDGET)
      // The timeout covers the whole call, the start included; a child that
      // outlived it is reported as running even if it exits a moment later.
      let end = Date.now() + ms
      let call = ctx?.call.entity.eid ?? o.call
      let id: string | undefined
      return await within(
        (async () => {
          id = await m.start(
            String(args.command ?? ''),
            await here(ctx),
            call,
            ctx?.session ?? o.session,
          )
          let signal = leaving(ctx)
          let p = await settle(m, id, { ms: end - Date.now(), signal }) ?? {}
          return {
            body: await shellResult(
              m,
              id,
              p,
              lines,
              signal?.aborted ? undefined : ms,
            ),
            value: processValue(id, p),
          }
        })(),
        ms + slack,
        () =>
          unanswered(
            id ? `process ${id}` : `the command${call ? ` (${call})` : ''}`,
            ms,
            slack,
            m.recording?.(id ?? call ?? ''),
          ),
      )
    },
    wait: async (args, ctx) => {
      let id = String(args.process ?? '')
      let ms = Number(args.timeout ?? 60_000)
      let signal = leaving(ctx)
      return await within(
        (async () => {
          let p = await settle(m, id, { ms, signal })
          if (!p) return { body: `no such process: ${id}` }
          return told(
            id,
            p.exit
              ? `process ${id} ${code(p.exit.code)}`
              : `process ${id} still running${pid(p)}${
                signal?.aborted ? '' : ` after ${ms}ms`
              }`,
            p,
          )
        })(),
        ms + slack,
        () =>
          unanswered(
            `the wait on process ${id}`,
            ms,
            slack,
            m.recording?.(id),
          ),
      )
    },
    stop: async (args) => {
      let id = String(args.process ?? '')
      let p = await m.look(id)
      if (!p) return { body: `no such process: ${id}` }
      if (p.exit) {
        return {
          body: `process ${id} ${code(p.exit.code)} already`,
          value: processValue(id, p),
        }
      }
      let grace = Number(args.grace ?? o.grace ?? 2000)
      await m.kill(id, 'SIGTERM')
      p = await settle(m, id, { ms: grace })
      if (p && !p.exit) {
        await m.kill(id, 'SIGKILL')
        p = await settle(m, id, { ms: grace })
      }
      if (!p) return { body: `no such process: ${id}` }
      return {
        body: p.exit
          ? `process ${id} ${code(p.exit.code)}`
          : `process ${id} signalled, no exit recorded yet`,
        value: processValue(id, p),
      }
    },
    read: async (args, ctx) => {
      let cwd = await here(ctx)
      if (Array.isArray(args.paths)) {
        let paths = args.paths.map((path) => under(cwd, String(path)))
        let stats = await m.stat(paths)
        return { body: JSON.stringify(stats), value: { paths, stats } }
      }
      let path = under(cwd, String(args.path ?? ''))
      try {
        return { body: await m.read(path) }
      } catch (e) {
        // A path that names no file is the caller's to correct, however the
        // machine said so; any other failure is the machine's own.
        let [found] = await m.stat([path]).catch(() => [])
        if (!found || found.kind == 'file') throw e
        throw new CallError('path', `No file at ${path}: ${SAID[found.kind]}`)
      }
    },
    write: async (args, ctx) => {
      let path = String(args.path ?? '')
      await m.write(
        under(await here(ctx), path),
        String(args.body ?? args.content ?? ''),
      )
      return { body: `wrote ${path}` }
    },
  }
}

let shellResult = async (
  m: Machine,
  id: string,
  p: Proc | null,
  lines: number,
  ms?: number,
) => {
  let head = p?.exit
    ? `process ${id} ${code(p.exit.code)}`
    : !p?.pid
    ? `process ${id} start unconfirmed — inspect before retrying`
    : `process ${id} still running${pid(p)}${
      ms == null ? '' : ` after ${ms}ms`
    } — wait or stop it by that id`
  return [head, ...await m.tail(id, lines)].join('\n')
}

/** Recover the command identified by its invocation, without starting one. */
export let shellReceipt = async (
  m: Machine,
  call?: string,
  lines = Number.MAX_SAFE_INTEGER,
): Promise<string | undefined> => {
  let id = call && await m.receipt?.(call)
  if (!id) return
  let process = await m.look(id)
  if (process) return shellResult(m, id, process, lines)
}

// Where a call launched its command, read from the process that names it, so a
// home changed since never redirects it. `call` is the id it was launched by.
let launched = async (g: Graph, call: string) => {
  let [row] = await g.read(
    line`.process.request=${call}&.limit=1&.fields=process`,
  )
  let at = row?.process as Comp | undefined
  if (at) {
    return { call, workspace: String(at.workspace), cwd: String(at.cwd) }
  }
  // For now: a command launched before calls ran their own tools was launched
  // by a second call, whose arguments hold its target.
  let second = derivedEid('workspace effect|' + call)
  let args = ((await g.get([second], ['call']))[0]?.call as Comp | undefined)
    ?.args as Comp | undefined
  if (args?.workspace && args.cwd) {
    return {
      call: second,
      workspace: String(args.workspace),
      cwd: String(args.cwd),
    }
  }
}

/** Bind tools to graph targets. The call keeps the arguments its writer gave,
 * and the process a command becomes records where it was launched and for which
 * call. A worker that leaves while a command or wait is unfinished puts the
 * call down (it throws the signal's reason); run again, it reads the process
 * it launched rather than launching another. */
export let workspaceTools = (
  g: Graph,
  workspaces: Workspaces,
  o: MachineOpts = {},
): Tool[] =>
  machineDeclared(o).map((declaration) => {
    let process = ['wait', 'stop'].includes(declaration.name)
    let parameters = declaration.parameters as Record<string, unknown>
    let properties = parameters.properties as Record<string, unknown>
    return {
      ...declaration,
      parameters: {
        ...parameters,
        properties: {
          ...properties,
          ...!process
            ? {
              workspace: str(
                "A workspace entity's eid; otherwise the session home. " +
                  "graph_query '.workspace.root=<directory>' finds the one " +
                  'at a directory',
              ),
              cwd: os(
                'Absolute command directory; otherwise the selected workspace default',
              ),
            }
            : {},
        },
      },
      // Repeating any of them is safe but a write.
      defers: () => declaration.name != 'write',
      run: async (args, ctx) => {
        let prior = ctx && declaration.name == 'shell'
          ? await launched(g, ctx.call.entity.eid)
          : undefined
        let target = process
          ? {
            workspace: await processWorkspace(g, String(args.process)),
            cwd: undefined,
          }
          : prior ?? await targetFor(g, ctx?.session, args)
        let answer = await machineOperations(
          await workspaces.connect(target.workspace),
          { ...o, cwd: () => target.cwd },
        )[declaration.name](
          args,
          ctx && prior
            ? { ...ctx, call: { ...ctx.call, entity: { eid: prior.call } } }
            : ctx,
        )
        let waited = ['shell', 'wait'].includes(declaration.name) &&
          answer.value
        if (waited && !waited.exit) ctx?.signal?.throwIfAborted()
        return answer.body ?? ''
      },
      ...declaration.name == 'shell'
        ? {
          recover: async (_args: Record<string, unknown>, ctx: ToolContext) => {
            let at = await launched(g, ctx.call.entity.eid)
            if (!at) {
              return 'Shell execution has no process receipt; inspect before retrying.'
            }
            return await shellReceipt(
              await workspaces.connect(at.workspace),
              at.call,
              o.lines,
            ) ??
              'Shell execution has no process receipt; inspect before retrying.'
          },
        }
        : {},
    }
  })

/**
 * Stop every command `session` started that has no `exit`, as the `stop` tool
 * does, for a host whose session is over. A workspace that refuses to connect
 * is skipped, as `overdue` skips it; any other failure is thrown once the
 * other commands are stopped. Answers the ids it stopped.
 */
export let stopStarted = async (
  g: Graph,
  workspaces: Workspaces,
  session: string,
): Promise<string[]> => {
  // A graph that stamps no writer does not know whose a command is.
  if (!g.vocab.prop('created', 'via')) return []
  // The session's own row can carry a `process` too: the run it is.
  let held = byWorkspace(
    await g.read(line`.process&!exit&!session&.created.via=${session}`),
  )
  let stopped = await Promise.allSettled(
    [...held].map(async ([workspace, ids]) => {
      let machine
      try {
        machine = await workspaces.connect(workspace)
      } catch (error) {
        if (error instanceof Refused) return []
        throw error
      }
      let { stop } = machineOperations(machine)
      let ends = await Promise.allSettled(
        ids.map((process) => stop({ process })),
      )
      for (let end of ends) if (end.status == 'rejected') throw end.reason
      return ids
    }),
  )
  return stopped.flatMap((s) => {
    if (s.status == 'rejected') throw s.reason
    return s.value
  })
}
