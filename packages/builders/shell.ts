// A builder tool that runs one build's shell job in a workspace its host lends.
// The job's binding and files go into a directory named by the attempt's key,
// so a retry under that key finds the process it started. Its setup runs once
// per distinct text in that workspace, its command runs there, and the
// outputs.json the command writes answers the call the way a tool's answer
// does (./answer.ts). A failure of any step fails the build with
// `failed{reason}`: its cause, then the last lines the workspace printed. A
// cut-off run fails no build, and effects.ts asks it again (`shelling`). A newer
// attempt of the build stops the processes its older attempts left running.
// A host with no workspace free (`Busy`) is asked again until PATIENCE is spent.
// Nothing here knows a container, an account or a meter: the host lends a
// workspace for as long as one job runs.
//
// A failure is reported unless it is a refusal (M-37965). The job's own outcome
// answers its binding: a nonzero exit, a timeout, or an outputs.json that is
// missing or off the contract is a CallError, which is expected. An exit of 126
// or 127 (the command could not run, or was not found) or above 128 (a signal
// killed it) is a fault, not the job's outcome, and is reported. A host still
// full after PATIENCE fails the build, and is reported too. A setup serves no
// one binding, and a workspace that loses a process, cannot learn an exit code
// or cannot read a tail is at fault: those are reported. The one exception is
// a job that ends `Halted`: a signal, or no exit code the workspace can learn.
// A newer attempt's stop leaves it so (`superseded`). Once its build has moved
// on, it reports nothing. Every other failure reports, a call its build has
// moved on from included (see `run`).

import { line } from '@yaks/query'
import type { Binding, Bundle, Comp, Graph, Tool } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { sha256, token } from '@yaks/graph/sha256'
import { type Clock, sleep, system } from '@yaks/fp'
import { settle, type Workspace } from '@yaks/machine'
import { refusalOf } from '@yaks/tools'
import { Busy, CallError, Interrupted } from '@yaks/tools/errors'
import { toolsSaid } from '@yaks/vocab/tools'
import doc from './vocab.json' with { type: 'json' }
import { BUILD, ids } from './build.ts'
import { Malformed, parse, type Wiring } from './answer.ts'
import { render } from './model.ts'

export let SHELL = 'builder_shell'
// The code of a run a restart cut off before its process started: nothing was
// bought, so effects.ts asks it again free of the ASKS tries (CUTS instead).
export let UNSTARTED = 'unstarted'
let definition = toolsSaid(doc).find((tool) => tool.name == SHELL)!

// A job's process ended by a signal, or with no exit code the workspace can
// learn: a newer attempt stopped it (`superseded`), or the workspace lost it.
// Its own type, so `run` silences only this, and only once the build has moved
// on from the call.
class Halted extends Error {
  override name = 'Halted'
}

// A newline as a value, so a script's lines join without an escape.
let NL = String.fromCharCode(10)

/** Lends the workspace a job's call runs in, for as long as `body` runs. The
 * host says which computer or container that is, what it costs and whether it
 * may run now: the shape of `storeWorkspace`. A refusal it throws fails the
 * build with its words, a `Busy` is asked again first, and any other throw is
 * a fault. */
export type Lend = <T>(
  call: Bundle,
  graph: Graph,
  body: (ws: Workspace) => Promise<T>,
) => Promise<T>

// The shell job a builder wears, as the graph reads it: an absent property is
// null.
type Job = {
  command: string
  setup?: string | null
  files?: Record<string, string> | null
  timeout?: number | null
  bytes?: number | null
}

type Args = {
  binding: Binding
  key: string
  shell_job?: Job | null
  wiring?: Wiring
}

// Seconds a command may run, and the most a job may ask for. A setup fetches a
// pinned toolchain once per workspace, so it gets the most.
let SECONDS = 60
let MOST_SECONDS = 240
// Bytes of outputs.json a job may write, and the most it may ask for.
let BYTES = 1 << 20
let MOST_BYTES = 8 << 20
/** How long a call waits for a host with no workspace free before its build
 * fails, in ms. */
export let PATIENCE = 30 * 60_000
// The last lines a failure says after its cause.
let TAIL = 20
// Where a job's directory lives, and where a setup leaves its marker.
let JOBS = 'jobs'
let MARKS = '.shell-setup'

let str = (v: unknown): string => v == null ? '' : String(v)
let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  b?.[name] as Comp | undefined

// A path lies inside the job directory: relative, and going nowhere above it.
let inside = (path: string): boolean =>
  path != '' && !path.startsWith('/') && !path.split('/').includes('..')

// A file's text, its $vars filled from the binding. A variable the query does
// not bind is the builder's mistake, said to it as a refusal.
let fill = (template: string, binding: Binding): string => {
  try {
    return render(template, binding)
  } catch (err) {
    throw new CallError('arguments', (err as Error).message)
  }
}

// Starts one command and answers its process. Its name is a receipt, so a retry
// under the same name finds the process it started rather than starting a second.
let launch = async (
  ws: Workspace,
  command: string,
  cwd: string | undefined,
  name: string,
): Promise<string> =>
  (await ws.receipt?.(name)) ?? await ws.start(command, cwd, name)

// Stops a process that is still running.
let stop = async (ws: Workspace, id: string): Promise<void> => {
  let proc = await ws.look(id)
  if (proc && !proc.exit) await ws.kill(id, 'SIGKILL')
}

// Waits for a launched process to end. Says why the command failed, if it did,
// along with the process it ran as. `fault` says the failure is the toolchain's
// or the workspace's, not the job's own outcome. `halted` says a signal or a
// lost exit ended it, as a stop does (`Halted`).
let finish = async (
  ws: Workspace,
  id: string,
  seconds: number,
  clock: Clock,
): Promise<{ id: string; why?: string; fault?: boolean; halted?: boolean }> => {
  let proc = await settle(ws, id, {
    ms: seconds * 1000,
    now: clock.now,
    sleep: (ms, signal) => sleep(ms, signal, clock),
  })
  // A process the workspace has lost is the workspace's fault, not an answer.
  if (!proc) throw new Error('The workspace lost the command it started')
  if (proc.exit?.code == 0) return { id }
  if (!proc.exit) {
    await ws.kill(id, 'SIGKILL')
    return { id, why: `The command did not finish within ${seconds} s` }
  }
  // An exit code the workspace cannot learn is the workspace's fault: its
  // process was lost, or its exit receipt came out empty. A job ends `halted`,
  // as a stop can also leave it; a setup reports it as any other fault.
  if (proc.exit.code == null) {
    return {
      id,
      why: 'The workspace could not learn the exit code of a command',
      fault: true,
      halted: true,
    }
  }
  // 126 and 127 mean the command could not run or was not found; above 128 a
  // signal killed it (137 is an out-of-memory kill). `work` fails the build with
  // those as a fault, and with any other exit as the job's CallError.
  let code = proc.exit.code
  let fault = code == 126 || code == 127 || code > 128
  return { id, why: `The command exited ${code}`, fault, halted: code > 128 }
}

// The last lines a process printed. A tail that cannot be read is the
// workspace's fault too: it is reported, and the failure keeps its cause.
let tailOf = (
  ws: Workspace,
  id: string,
  report: ((err: unknown) => void) | undefined,
): Promise<string[]> =>
  ws.tail(id, TAIL).catch((err) => {
    report?.(err)
    return []
  })

// The job's outputs.json, read whole up to its byte limit. Each way it can be
// missing or unusable says so.
let outputsOf = async (
  ws: Workspace,
  path: string,
  max: number,
): Promise<unknown> => {
  if (!ws.readBytes) throw new Error('This workspace reads no files')
  let bytes: Uint8Array
  try {
    bytes = await ws.readBytes(path, max)
  } catch (err) {
    if (err instanceof CallError && err.code == 'size') {
      throw new CallError(
        'output',
        `outputs.json is over the ${max} byte limit`,
      )
    }
    if (err instanceof CallError && err.code == 'path') {
      throw new CallError('output', 'The command wrote no outputs.json')
    }
    throw err
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch (err) {
    throw new CallError(
      'output',
      `outputs.json is not JSON: ${(err as Error).message}`,
    )
  }
}

// The build's failure and its reason, kept under the build's key: no door asks
// again until its inputs change. A build that has moved on to another call has
// nothing to fail.
let failed = async (
  graph: Graph,
  call: Bundle,
  reason: string,
): Promise<Bundle[]> => {
  let build = str(comp(call, 'call')?.source)
  let [row] = await graph.get([build])
  if (comp(row, BUILD)?.call != call.entity.eid) return []
  return [{
    entity: { eid: build },
    failed: { reason },
    $was: { [BUILD]: { call: token(call.entity.eid) } },
  }]
}

// A host with no workspace free is asked again: the runner puts the call down
// and its effect takes it up after the wait (@yaks/tools `Busy`), holding
// nothing meanwhile. Each wait is as long as the call has waited so far, so
// waits double, and the last try comes as PATIENCE ends. Undefined once it has.
let again = (call: Bundle, err: Busy, now: number): Busy | undefined => {
  let since = Math.max(
    ...[comp(call, 'created')?.at, comp(call, 'wake')?.at]
      .filter((at) => at != null).map((at) => Date.parse(String(at))),
  )
  let waited = now - since
  return waited < PATIENCE
    ? new Busy(
      err.message,
      Math.min(Math.max(err.after, waited), PATIENCE - waited),
    )
    : undefined
}

// Whether the build still waits on this call. A newer revision, or a cut-off
// run's re-ask, takes its place, and a call it has left runs nothing.
let current = async (call: Bundle, graph: Graph): Promise<boolean> => {
  let [run] = await graph.get([str(comp(call, 'call')?.source)])
  return str(comp(run, BUILD)?.call) == call.entity.eid
}

// What a cut-off run is told. A cut before its process started bought nothing,
// so it says so (`UNSTARTED`), and effects.ts asks it again free of the ASKS
// tries. The process started once the workspace has a receipt for the
// attempt's key; a workspace with no receipts cannot say, so its cut counts as
// started.
let cutOff = async (
  ws: Workspace,
  call: Bundle,
  err: unknown,
): Promise<unknown> => {
  if (!(err instanceof Interrupted) || !ws.receipt) return err
  let attempt = str((comp(call, 'call')?.args as Args | undefined)?.key)
  if (await ws.receipt?.(attempt)) return err
  return new Interrupted(err.message, UNSTARTED)
}

// The key of the attempt the build waits on now. A cut-off run's re-ask keeps
// it, and a newer revision replaces it for good: no key comes back.
let keyOf = async (graph: Graph, build: string): Promise<string> => {
  let [run] = await graph.get([build])
  return str(comp(run, BUILD)?.key)
}

// A newer revision of the build stops the processes its older attempts left
// running, so one runs for the build (agent.ts `superseded`). The build's key
// names the attempt it keeps, read here rather than taken from the caller: a
// call a newer one has overtaken must not stop the newer attempt's process.
// The calls are read before the key. An attempt writes its call and its key
// together, so a call seen here under any other key is older than the build's,
// and an attempt that lands after the calls are read is not among them.
let superseded = async (
  ws: Workspace,
  graph: Graph,
  build: string,
): Promise<void> => {
  let calls = await graph.read(line`.call.source=${build}&*`)
  let kept = await keyOf(graph, build)
  if (!kept) return
  let older = new Set(
    calls
      .map((c) => (comp(c, 'call')?.args as Args | undefined)?.key)
      .filter((key): key is string => !!key && key != kept),
  )
  for (let key of older) {
    let id = await ws.receipt?.(key)
    if (id) await stop(ws, id)
  }
}

/** The shell tool. A builder's call runs its job in the workspace `use` lends.
 * `clock` times the waits (a test gives a virtual one). `report` hears a fault
 * of ours or of the workspace's, and a host still full after PATIENCE, never a
 * refusal or the job's own outcome. */
export let shellTool = (
  use: Lend,
  options: { clock?: Clock; report?: (err: unknown) => void } = {},
): Tool => {
  let clock = options.clock ?? system
  // The job, run in the workspace lent for it: its answer, or the throw that
  // fails its build.
  let work = async (
    ws: Workspace,
    call: Bundle,
    graph: Graph,
  ): Promise<Bundle[]> => {
    let callEid = call.entity.eid
    let build = str(comp(call, 'call')?.source)
    let args = comp(call, 'call')?.args as Args
    let job = args.shell_job
    if (!job?.command) {
      throw new CallError('arguments', 'The builder has no shell_job command')
    }
    // Named by the attempt's key, not the call: a retry under the same key is a
    // new call, and it finds the process the first one started.
    let attempt = args.key
    if (!inside(attempt)) {
      throw new CallError('arguments', 'The call names no attempt key')
    }
    let seconds = Math.min(job.timeout ?? SECONDS, MOST_SECONDS)
    let max = Math.min(job.bytes ?? BYTES, MOST_BYTES)
    let dir = `${JOBS}/${attempt}`
    await ws.write(`${dir}/input.json`, JSON.stringify(args.binding))
    for (let [path, template] of Object.entries(job.files ?? {})) {
      if (!inside(path)) {
        throw new CallError(
          'arguments',
          `${path} is not a file of the job directory`,
        )
      }
      await ws.write(`${dir}/${path}`, fill(template, args.binding))
    }
    if (job.setup) {
      let mark = sha256(job.setup)
      let [held] = await ws.stat([`${MARKS}/${mark}`])
      // A setup that failed leaves no marker, so the next call runs it.
      if (held?.kind != 'file') {
        let id = await launch(
          ws,
          [
            'set -e',
            job.setup,
            `mkdir -p ${MARKS} && touch ${MARKS}/${mark}`,
          ].join(NL),
          undefined,
          `${attempt}-setup`,
        )
        let setting = await finish(ws, id, MOST_SECONDS, clock)
        if (setting.why) {
          // A setup serves no one binding, so its failure is a fault: reported.
          throw new Error([
            `Setup: ${setting.why}`,
            ...await tailOf(ws, setting.id, options.report),
          ].join(NL))
        }
      }
    }
    // A revision that landed while the setup ran has taken the build: this call
    // starts nothing, and the older attempts' processes are stopped before the
    // one that is current starts its own.
    if (!await current(call, graph)) return []
    await superseded(ws, graph, build)
    let id = await launch(ws, job.command, dir, attempt)
    // A revision that landed since that check may have swept before this process
    // started, so this call stops its own. A re-ask under the same key shares the
    // process, which goes on.
    if (await keyOf(graph, build) != attempt) {
      await stop(ws, id)
      return []
    }
    let ran = await finish(ws, id, seconds, clock)
    if (ran.why) {
      let reason = [ran.why, ...await tailOf(ws, ran.id, options.report)]
        .join(NL)
      if (ran.halted) throw new Halted(reason)
      throw ran.fault ? new Error(reason) : new CallError('job', reason)
    }
    let value = await outputsOf(ws, `${dir}/outputs.json`, max)
    try {
      parse(value, ids(args.binding), graph.vocab, (slot) => slot, args.wiring)
    } catch (err) {
      if (err instanceof Malformed) {
        throw new CallError('output', `outputs.json: ${err.message}`)
      }
      throw err
    }
    return [{ entity: { eid: mint() }, output: { source: callEid, value } }]
  }
  return {
    ...definition,
    run: async (call: Bundle, graph: Graph): Promise<Bundle[]> => {
      // A call its build has moved on from runs nothing, and lends no workspace.
      if (!await current(call, graph)) return []
      try {
        return await use(call, graph, async (ws) => {
          try {
            return await work(ws, call, graph)
          } catch (err) {
            throw await cutOff(ws, call, err)
          }
        })
      } catch (err) {
        // A cut-off run fails no build; the runner records it as interrupted.
        if (err instanceof Interrupted) throw err
        // A host still full after PATIENCE fails the build, so it is reported;
        // a wait before that is asked again and reports nothing.
        if (err instanceof Busy) {
          let wait = again(call, err, clock.now())
          if (wait) throw wait
        }
        // A job a newer attempt stopped ends `Halted` (`superseded`), and that
        // reports nothing once the build has moved on. Any other failure
        // reports, a call the build has moved on from included; a refusal
        // never does.
        let stopped = err instanceof Halted && !await current(call, graph)
        if (!stopped && !refusalOf(err)) options.report?.(err)
        return await failed(
          graph,
          call,
          err instanceof Error ? err.message : String(err),
        )
      }
    },
  }
}
