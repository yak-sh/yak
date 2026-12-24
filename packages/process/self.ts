import * as system from './system.ts'
// The process you are IN, recorded like any other.
//
// This package already describes a program running on a machine, with
// `process{pid, command, cwd}` and then `exit{code}` once it is over, and it
// describes programs somebody here launched. The one it never described was
// the program doing the launching. So it does now: a process opening a graph
// writes a row for itself on the way in, with the `runtime` it runs on, and
// records its exit code on the way out.
//
// Two things follow from that row, and they are why it is worth writing.
//
// A write comes through something even when no client made a request — the
// rules a transaction fires, the effects that run after it commits, a file
// somebody imports — and that something is this run of this program, not a
// name a config file made up. So this row is the instrument the server writes
// through (@yaks/cli), which makes `created.via` on any row the answer to "which
// run wrote this", and a child process's row, written by its parent,
// identifies its parent without needing a property for it. A process is never
// the actor in `by`: it acts for nobody.
//
// A run that opened a graph says which roles it serves (@yaks/cli `compose`):
// the graph, `web`, `effects`, a plugin's service by its name. Start-up work
// is owed by the one that starts working the effects, not by every run
// (@yaks/effects `start`), since a command passing through changes nothing it
// would do.
//
// The id is minted once, in memory, and it is a uuid rather than something
// derived from the process: two runs of one command are two different runs, and
// the kernel recycles a pid within the hour.
//
// A Worker thread that opens a graph is a run of its own, with a row of its
// own in the pid it runs in. It has to be: what it holds must be free the
// moment it is over, and its pid goes on after it, so its `exit` is what says
// it is over (./run.ts `gone`). A process that ends its thread where it stands
// names it first ({@link become}), and writes that `exit` for it.

import type { Bundle, Eid } from '@yaks/graph'
import { EXIT, PROCESS, RUNTIME, type Runtime } from './comp.ts'

let mine: Eid | undefined

/** This process, as an entity — minted once, the same for every graph it
 * opens. */
export let selfEid = (): Eid => mine ??= crypto.randomUUID() as Eid

/** Run as `eid`: the name the process starting this Worker thread gave it, so
 * that process can speak of the thread after it is gone. Called before
 * anything asks {@link selfEid}; a thread already named otherwise refuses. */
export let become = (eid: Eid): void => {
  if (mine && mine != eid) throw new Error(`this thread is ${mine} already`)
  mine = eid
}

/** Start as a run of its own in a process started from a heap snapshot: the
 * process that built the snapshot may have named itself, and every process
 * started from it would otherwise carry that name. */
export let resume = (): void => {
  system.resume()
  mine = undefined
}

/** What a run records about itself where the runtime cannot tell it (a test
 * standing in for a process, a caller naming its children its own way). */
export type SelfOpts = {
  /** the process id (default this one's) */
  pid?: number
  /** the command line, argv joined by spaces (default this one's) */
  command?: string
  /** where it runs (default this one's) */
  cwd?: string
  /** the roles it serves where it opened a graph (@yaks/cli `compose`) */
  roles?: string[]
}

// The program a person ran: the executable, or under `deno` the script it
// runs — `yak.ts` is `yak` — since `deno run … yak.ts task new` is what a `yak`
// on the PATH execs, and `yak task new` is what the person typed.
let program = (): string => {
  let exe = system.execPath().split('/').pop() ?? 'deno'
  if (!/^(deno|node)(\.exe)?$/.test(exe)) return exe
  let script = new URL(system.mainModule).pathname.split('/').pop() ?? ''
  return script.replace(/\.[cm]?[jt]sx?$/, '') || exe
}

let line = (): string => {
  try {
    return [program(), ...system.args].join(' ')
  } catch {
    return 'yak'
  }
}

let here = (): string | undefined => {
  try {
    return system.cwd()
  } catch {
    return undefined
  }
}

// The operating system and its release, or only its name where reading the
// release is not permitted.
let operating = (): string => {
  try {
    return `${system.build.os} ${system.osRelease()}`
  } catch {
    return system.build.os
  }
}

/** What this process runs on: the runtime, its version and the operating
 * system. */
export let runtime = (): Runtime => ({
  name: system.runtimeName,
  version: system.runtimeVersion,
  os: operating(),
})

/**
 * The bundle a process writes when it starts: itself, running, and what it
 * runs on.
 *
 * ```ts
 * import { started } from '@yaks/process'
 *
 * // await graph.apply([started()])
 * ```
 */
export let started = (o: SelfOpts = {}): Bundle => {
  let cwd = o.cwd ?? here()
  return {
    entity: { eid: selfEid() },
    [PROCESS]: {
      pid: o.pid ?? system.pid,
      command: o.command ?? line(),
      ...cwd ? { cwd } : {},
      ...o.roles ? { roles: o.roles } : {},
    },
    [RUNTIME]: runtime(),
  }
}

/**
 * The bundle it writes at the end. A code it does not know is left out rather
 * than guessed — an `exit` with nothing in it still records that the run is
 * over, which is the fact anything reading the row is after.
 */
export let ended = (code?: number | null): Bundle => ({
  entity: { eid: selfEid() },
  [EXIT]: code == null ? {} : { code },
})
