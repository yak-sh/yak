import * as disk from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { command as launchCommand } from '@yaks/process/command'
// A systemd ExecStopPost reports outside the failed process, so a timeout or
// SIGKILL cannot silence it. Exit metadata and bounded output from that
// invocation go to the ordinary spool; the environment is never copied.
//
// A clean stop is a failure too when it leaves its template with no instance
// ready: an in-place `systemctl restart` of the only web refuses every
// connection until the new one listens, and an MCP client that retries for
// seconds gives up for good. `yak restart` stops old units only once their
// replacements are ready (./restart.ts), so a handover reports nothing; its
// `--replace` hands over a role that already runs current code. Nor does a
// stop whose replacement failed while this unit drained and is coming back:
// the gap is that failure's, which its own hook reports.
import type { Command } from './run.ts'
import { names, read } from './config.ts'
import { instanceOf } from './unit-name.ts'

export type UnitExit = {
  unit: string
  result?: string
  code?: string
  status?: string
  invocation?: string
  /** how many other instances of the unit's template are ready, when asked
   * (`others`) */
  others?: number
  /** systemd is bringing one of them back from a failure (`recovering`) */
  recovering?: boolean
  /** the machine the unit ran on, when it was not this one */
  machine?: string
}

export let unitFailure = (exit: UnitExit): Error | undefined => {
  if (exit.result == 'success' && exit.others === 0 && !exit.recovering) {
    return Object.assign(
      new Error(
        `systemd unit ${exit.unit} stopped with no other ${
          instanceOf(exit.unit)?.[0]
        }@ ready, so nothing serves it until one starts; ` +
          '`yak restart` hands over ready-first',
      ),
      { name: 'SystemdUnitAlone' },
    )
  }
  if (!exit.result || exit.result == 'success') return
  return Object.assign(
    new Error(
      `systemd unit ${exit.unit}${
        exit.machine ? ` on ${exit.machine}` : ''
      } failed: ${exit.result} (${exit.code ?? 'unknown'} ${
        exit.status ?? 'unknown'
      })`,
    ),
    { name: 'SystemdUnitFailure' },
  )
}

// Keep failures of the same unit together only when their termination and
// known diagnostic agree. The reporter's normal message key drops numbers,
// which would give every numeric exit code the same bug.
let diagnostics = [
  ['heap-exhausted', /Fatal JavaScript out of memory/i],
  ['runtime-panic', /Deno has panicked/i],
  ['shutdown-deadline', /yak work shutdown did not drain/i],
  ['inspector-address-in-use', /Failed to start inspector server/i],
  ['dependency-resolution', /Deno expects the node_modules\/ directory/i],
  ['disk-full', /No space left on device/i],
  ['duplicate-component', /component '.+' is declared twice, by /i],
] as const

let failureKey = (exit: UnitExit, stderr: string) => {
  let unit = instanceOf(exit.unit)?.[0] ?? exit.unit
  let diagnosis = diagnostics.find(([, message]) => message.test(stderr))?.[0]
  return JSON.stringify([
    'systemd',
    unit,
    exit.result,
    exit.code,
    exit.status,
    diagnosis,
    ...exit.machine ? [exit.machine] : [],
  ])
}

export type Run = (
  command: string,
  args: string[],
) => Promise<{ code: number; stdout: string }>

let execute: Run = async (command, args) => {
  let output = await launchCommand(command, {
    args,
    stdout: 'piped',
    stderr: 'null',
    stdin: 'null',
  }).output()
  return { code: output.code, stdout: new TextDecoder().decode(output.stdout) }
}

// The last 8192 characters, without the ANSI styling journald keeps.
let bounded = (text: string) =>
  // deno-lint-ignore no-control-regex -- remove journald's ANSI styling
  text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').slice(-8192).trim()

/** An exit another machine sent: the hook's variables as systemd names them,
 * one `NAME=value` a line, then a blank line and the invocation's output.
 *
 * ```ts
 * import { sentExit } from './unit_failure.ts'
 * import { equal } from '@yaks/testing'
 *
 * let sent = 'SERVICE_RESULT=exit-code\nEXIT_STATUS=1\n\nbuild failed\n'
 * let { exit, output } = sentExit('bake.service', 'docker', sent)
 * equal([exit.result, exit.status, output], ['exit-code', '1', 'build failed'])
 * ```
 */
export let sentExit = (
  unit: string,
  machine: string,
  text: string,
): { exit: UnitExit; output: string } => {
  let [head, ...rest] = text.split('\n\n')
  let said = new Map(
    head.split('\n').map((line) => {
      let at = line.indexOf('=')
      return [line.slice(0, at), line.slice(at + 1).trim()] as const
    }),
  )
  if (!said.get('SERVICE_RESULT')) {
    throw new Error(`${unit} on ${machine} sent an exit with no SERVICE_RESULT`)
  }
  return {
    exit: {
      unit,
      machine,
      result: said.get('SERVICE_RESULT'),
      code: said.get('EXIT_CODE'),
      status: said.get('EXIT_STATUS'),
      invocation: said.get('INVOCATION_ID'),
    },
    output: bounded(rest.join('\n\n')),
  }
}

/** Read only this invocation, never a previous restart's output. Journald
 * merges stdout and stderr for these units, so retain both. A host whose
 * runtime journal is root-only may allow a noninteractive privileged read. */
export let unitOutput = async (
  exit: UnitExit,
  run: Run = execute,
): Promise<string> => {
  if (!exit.invocation || !/^[a-f0-9]{32}$/i.test(exit.invocation)) return ''
  return await journal([
    '--output=cat',
    '--lines=40',
    `_SYSTEMD_USER_UNIT=${exit.unit}`,
    `_SYSTEMD_INVOCATION_ID=${exit.invocation}`,
    `_UID=${system.uid()}`,
    '_TRANSPORT=stdout',
  ], run)
}

// What the journal answers, asked as this user and then with sudo; '' when
// neither can read it.
let journal = async (asked: string[], run: Run): Promise<string> => {
  let args = ['--quiet', '--no-pager', ...asked]
  for (
    let [command, prefix] of [
      ['journalctl', []],
      ['sudo', ['-n', 'journalctl']],
    ] as const
  ) {
    try {
      let output = await run(command, [...prefix, ...args])
      if (output.code == 0 && output.stdout.trim()) {
        return bounded(output.stdout)
      }
    } catch { /* A missing journal must not silence the failure report. */ }
  }
  return ''
}

/** What may have killed a unit that ended by a signal, or by winding down on a
 * SIGTERM (143), which systemd may count as a success. systemd names the signal
 * and never its sender, so this reads the machine's memory just after
 * (`memory`) and what an out-of-memory killer logged in the two minutes before
 * (`killer`). A unit its watchdog ended went quiet for the watchdog's three
 * minutes first (./yak-unit-watchdog.conf), as a machine short of memory makes
 * it, so its `killer` reaches back six. Each is left out when it cannot be read
 * or says nothing. */
export let killEvidence = async (
  exit: UnitExit,
  run: Run = execute,
  file: (path: string) => Promise<string> = disk.readTextFile,
): Promise<Record<string, string>> => {
  let quiet = exit.result == 'watchdog'
  if (!quiet && exit.result != 'signal' && exit.status != '143') return {}
  let read = (path: string) => file(path).catch(() => '')
  let [info, pressure, killer] = await Promise.all([
    read('/proc/meminfo'),
    read('/proc/pressure/memory'),
    journal([
      '--output=short-iso',
      `--since=-${quiet ? 6 : 2}min`,
      '--lines=20',
      '--identifier=earlyoom',
      '--identifier=earlyoom-notify',
      '--identifier=systemd-oomd',
      '--identifier=kernel',
      '--grep=kill|oom|sigterm|out of memory',
    ], run),
  ])
  let memory = [
    ...info.split('\n').filter((line) =>
      /^(MemTotal|MemAvailable|SwapTotal|SwapFree):/.test(line)
    ),
    pressure.trim(),
  ].filter(Boolean).join('\n')
  return { ...memory ? { memory } : {}, ...killer ? { killer } : {} }
}

export let reportUnit = async (
  exit: UnitExit,
  report: (error: Error, tags: Record<string, string>) => Promise<void>,
  output: (exit: UnitExit) => Promise<string> = unitOutput,
  evidence: (exit: UnitExit) => Promise<Record<string, string>> = () =>
    Promise.resolve({}),
): Promise<void> => {
  let error = unitFailure(exit)
  if (!error) return
  let [stderr, found] = await Promise.all([output(exit), evidence(exit)])
  if (exit.result != 'success') {
    Object.assign(error, { fault: failureKey(exit, stderr) })
  }
  await report(
    error,
    {
      ...Object.fromEntries(
        Object.entries(exit).filter(([, value]) => value != null)
          .map(([key, value]) => [key, String(value)]),
      ),
      ...stderr ? { stderr } : {},
      ...found,
    },
  )
}

export let unitFailureCommand: Command = {
  name: 'unit_failure',
  noun: 'unit',
  verb: 'failure',
  title: 'Report a systemd unit that failed to the tracker',
  description:
    'Report a systemd unit that failed, or stopped with no other instance of its template ready, from ExecStopPost to the configured tracker spool',
  positional: ['unit'],
  offered: (c) => names(c.config, 'tracker'),
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['unit'],
    properties: {
      unit: { type: 'string', description: 'the unit that ended (%n)' },
      machine: {
        type: 'string',
        description: 'the machine that sent `exit`, when the unit ran there',
      },
      exit: {
        type: 'string',
        description:
          'what that machine sent (`-` reads stdin): the ExecStopPost variables as NAME=value lines, a blank line, then the output',
      },
    },
  },
  run: async (args, context) => {
    let sent = args.machine == null ? undefined : sentExit(
      String(args.unit),
      String(args.machine),
      String(args.exit ?? ''),
    )
    let exit: UnitExit = sent?.exit ?? {
      unit: String(args.unit),
      result: system.env.get('SERVICE_RESULT'),
      code: system.env.get('EXIT_CODE'),
      status: system.env.get('EXIT_STATUS'),
      invocation: system.env.get('INVOCATION_ID'),
    }
    let runtimeDir = system.env.get('XDG_RUNTIME_DIR')
    if (!sent && exit.result == 'success' && runtimeDir) {
      let { others, recovering } = await import('./restart.ts')
      exit.others = await others(exit.unit, runtimeDir)
      if (exit.others === 0) exit.recovering = await recovering(exit.unit)
    }
    if (!unitFailure(exit)) return 0
    if (!context.config) throw new Error('unit failure needs --config')
    let config = read(context.config)
    if (!config.tracker) throw new Error('unit failure needs a tracker spool')
    let { reporter } = await import('./report.ts')
    let report = reporter(config, undefined, undefined, {
      command: 'systemd unit',
      source: 'systemd',
    })
    await reportUnit(
      exit,
      (error, tags) => report(error, { tags }),
      sent && (() => Promise.resolve(sent.output)),
      // Another machine's kill left nothing to read on this one.
      sent ? undefined : killEvidence,
    )
    await report.close()
    return 0
  },
}
