// The five components this package ships, as one vocabulary document to load
// beside your own.
//
//   service{command, cwd, restart, attempts}   a program that should run
//   stack{kind, name}                          the child stack it serves
//   process{pid, command, cwd}                 a program that is running
//   runtime{name, version, os}                 what one of ours runs on
//   exit{code}                                 it is over, and how
//
// A process is an entity, not a field on whatever asked for it. That is the
// whole idea: the same components describe a provider CLI a session is a
// transcript of, a web server a supervisor keeps running, and a long-running
// tool call — so one piece of code records every exit code, and one component
// name covers every pid.
//
// `pid` is the only property an adopted process has, because a pid is the only
// handle you get on a process nobody here launched. `command` and `cwd` are
// present exactly when we started it: they hold the command we asked for, not
// what the kernel reports, and a supervisor that has to start the program again
// keeps its own copy rather than reading it back.
//
// `service` is the wanted half of the same entity: the supervisor acts on a
// component recording that a program should be running, never on a function
// call. It is stored on the same entity the process lands on — one entity is
// one supervised program, and reading it tells the whole story (what we want,
// what is running, how the last attempt ended, how many times it has crashed
// and been restarted). To stop a service, write a `stop` component, the marker
// @yaks/session already defines for "nothing happens after this", on the
// service entity itself: no second entity to clean up and no reference to fill
// in.
//
// `exit` is a separate component rather than a nullable property on `process`,
// because their absence means different things: a process with no `exit` is
// running (or was, when we last looked), and that is the query the server makes
// when it starts up. `exit` is never rewritten; on a supervised entity the
// transaction that records the next attempt deletes it, so nothing ever reads a
// fresh pid beside a stale exit code. An unsupervised process keeps its `exit`
// forever, and running the program again creates a new entity.
//
// Output is not a component: what a process prints stays in its files, and
// `tail` (./run.ts) reads it.

import type { Entity } from '@yaks/graph'
import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }

/** The component recording that a program should be running. */
export let SERVICE = 'service'

/** The component naming a child stack served as a process. */
export let STACK = 'stack'

/** The component naming a running program. */
export let PROCESS = 'process'

/** The component recording what a process of ours runs on. */
export let RUNTIME = 'runtime'

/** The component recording that it is over. */
export let EXIT = 'exit'

/** What to do when a service's process exits — systemd's three values. */
export type Restart = 'never' | 'on-failure' | 'always'

/** A program that should be running. */
export type Service = {
  /** the command line to run, argv joined by spaces */
  command?: string | null
  /** where to run it; absent means the supervisor's own working directory */
  cwd?: string | null
  /** what to do when it exits; absent means never */
  restart?: Restart | null
  /** how many times it has been started again after an exit */
  attempts?: number | null
}

/** A tracked process. */
export type Process = {
  /** original launch workspace; a local observer must not inspect its pid */
  workspace?: string | null
  /** the process id on the machine tracking it */
  pid?: number | null
  /** the command line it was launched with — absent on an adopted process */
  command?: string | null
  /** where it was launched — absent on an adopted process */
  cwd?: string | null
  /** the roles it serves, where it opened a graph */
  roles?: string[] | null
  /** the process launching it and reading how it goes, or the one that took
   * it up after: an entity, not a pid */
  watcher?: string | null
  /** the graph request this launch answers */
  request?: string | null
}

/** What a process of ours runs on, as it says about itself. */
export type Runtime = {
  /** the runtime, lowercase: `deno` */
  name?: string | null
  /** the runtime's version */
  version?: string | null
  /** the operating system and its release: `linux 6.8.0-45-generic` */
  os?: string | null
}

/** What is recorded about a process that has ended. */
export type Exit = {
  /** the exit code it reported; absent when the end was observed but the code
   * was not */
  code?: number | null
  /** how many of the run's processes the kernel's OOM killer ended at its
   * memory limit while it ran (Linux, its scope's memory.events); absent when
   * none were or nothing counts them */
  oom?: number
  /** a storage failure observed while the process was ending, or the machine
   * restarting under it (`reboot`), which ends a run with no code */
  reason?: 'disk_full' | 'exit_write_failed' | 'reboot'
}

/** A bundle carrying a process, as {@link Store.running} returns. */
export type Tracked = { entity: Entity } & { process: Process; exit?: Exit }

/**
 * The process vocabulary, to load beside your own:
 * `loadVocab([processDoc, ...mine])`. It does not describe why a process
 * runs — that is an ordinary entity in your own vocabulary pointing at this
 * one.
 */
export let processDoc: VocabDoc = doc
