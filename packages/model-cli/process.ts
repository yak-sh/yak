import * as io from '@yaks/file/io'
import {
  AttemptFailure,
  call,
  CallFailed,
  type Observe,
  original,
} from '@yaks/outside'
import {
  type ChildProcess,
  command,
  type CommandOptions,
} from '@yaks/process/command'

/** Everything a headless turn lends the child process. The login is found
 * by the executable in its own configuration directory. */
export type Invocation = {
  command: string
  args: string[]
  env: Record<string, string>
  files?: Record<string, string>
  stdin?: string
  signal?: AbortSignal
}

/** Exit status and captured output of one headless turn. */
export type Output = { code: number; stdout: string; stderr: string }

/** Runs the executable in a private temporary directory. */
export type Run = (invocation: Invocation) => Promise<Output>

type Spawn = (program: string, options: CommandOptions) => Pick<
  ChildProcess,
  'started' | 'stdin' | 'output' | 'kill'
>
let spawn: Spawn = (program, options) => command(program, options).spawn()

let collect = async (
  invocation: Invocation,
  cwd: string,
  signal: AbortSignal,
  spawn: Spawn,
): Promise<Output> => {
  signal.throwIfAborted()
  let child = spawn(invocation.command, {
    args: invocation.args,
    cwd,
    clearEnv: true,
    env: invocation.env,
    stdin: invocation.stdin == null ? 'null' : 'piped',
    stdout: 'piped',
    stderr: 'piped',
    // Its own process group: a signal to the host's group leaves the turn in
    // flight to the host, which drains.
    detached: true,
  })
  let stop = () => child.kill('SIGKILL')
  signal.addEventListener('abort', stop, { once: true })
  let collected = child.output()
  try {
    if (signal.aborted) stop()
    await child.started
    if (invocation.stdin != null) {
      let writer = child.stdin.getWriter()
      // An early CLI refusal can close stdin before it has read the prompt.
      await writer.write(new TextEncoder().encode(invocation.stdin))
        .then(() => writer.close()).catch(() => {})
    }
    let { code, stdout, stderr } = await collected
    signal.throwIfAborted()
    let decode = new TextDecoder()
    return {
      code,
      stdout: decode.decode(stdout),
      stderr: decode.decode(stderr),
    }
  } finally {
    stop()
    await collected.catch(() => {})
    signal.removeEventListener('abort', stop)
  }
}

/** Run and collect one child; cancellation kills it before workspace cleanup. */
export let run = async (
  invocation: Invocation,
  options: { service?: string; observe?: Observe; spawn?: Spawn } = {},
): Promise<Output> => {
  invocation.signal?.throwIfAborted()
  let cwd = await io.makeTempDir({ prefix: 'yak-model-cli-' })
  try {
    for (let [name, contents] of Object.entries(invocation.files ?? {})) {
      let at = name.lastIndexOf('/')
      if (at > 0) {
        await io.mkdir(`${cwd}/${name.slice(0, at)}`, { recursive: true })
      }
      await io.writeTextFile(`${cwd}/${name}`, contents)
    }
    let running: Promise<Output> | undefined
    let exited: Output | undefined
    try {
      return await call({
        service: options.service ?? 'model-cli',
        name: 'run model process',
        replay: { kind: 'never' },
      }, async (signal) => {
        running = collect(invocation, cwd, signal, options.spawn ?? spawn)
        let output = await running
        if (output.code) {
          exited = output
          throw new AttemptFailure({ response: output })
        }
        return output
      }, { signal: invocation.signal, observe: options.observe })
    } catch (error) {
      // The protocol owns the meaning of a nonzero exit and its diagnostics.
      if (exited && error instanceof CallFailed && error.raw === exited) {
        return exited
      }
      throw original(error)
    } finally {
      // The boundary may stop waiting on abort before the child has exited.
      await running?.catch(() => {})
    }
  } finally {
    await io.remove(cwd, { recursive: true, force: true })
  }
}
