// Whether a held thread was short of memory. A thread that touches a page
// swapped out, or needs one while none is free, waits on the disk without
// reading or writing a file of its own, so neither its call nor the files
// written beside it say why. Linux keeps running totals that do.
import { type Proc, proc } from './stall_writes.ts'

/** Totals so far. `faults` are the pages the thread had to wait to have read
 * in. `out` and `in` are the pages swapped and `stalls` the times a thread had
 * to free memory before it got any, all three for the whole machine, a
 * container's host included. `waited` is the ms in which some thread of this
 * one's cgroup waited for memory. */
export type Memory = {
  faults: number
  out: number
  in: number
  stalls: number
  waited?: number
}

let PAGE = 4096

let pressure = ({ read }: Proc, place: string): number | undefined => {
  try {
    let group = /^0::(.*)$/m.exec(read(`/proc/${place}/cgroup`))?.[1]
    if (group == undefined) return
    let text = read(`/sys/fs/cgroup${group}/memory.pressure`)
    let us = /^some .*total=(\d+)/m.exec(text)?.[1]
    return us == undefined ? undefined : Number(us) / 1000
  } catch { /* no cgroup v2 here, or it keeps no pressure */ }
}

/** The totals now for the thread at `place` under /proc; undefined where the
 * platform does not say. */
export let memoryNow = (
  place: string,
  from: Proc = proc,
): Memory | undefined => {
  try {
    let stat = from.read(`/proc/${place}/stat`)
    let vm = from.read('/proc/vmstat')
    let count = (name: string) =>
      [...vm.matchAll(new RegExp(`^${name} (\\d+)$`, 'gm'))]
        .reduce((n, [, value]) => n + Number(value), 0)
    let faults = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[9])
    if (!Number.isFinite(faults)) return
    let waited = pressure(from, place)
    return {
      faults,
      out: count('pswpout'),
      in: count('pswpin'),
      stalls: count('allocstall\\w*'),
      ...waited == undefined ? {} : { waited },
    }
  } catch { /* the thread ended, or this platform has none */ }
}

let mb = (pages: number) => `${(pages * PAGE / 1e6).toFixed(1)} MB`
let secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/// short({ faults: 1, out: 0, in: 0, stalls: 2, waited: 0 }, { faults: 9, out: 1000, in: 500, stalls: 5, waited: 6200 }, 7000) -> 'memory over 7.0 s: the thread had 8 major page faults; its cgroup waited 6.2 s for memory; machine-wide, 4.1 MB swapped out, 2.0 MB swapped in, 3 stalls to free memory'
/** What grew between two readings `ms` apart. */
export let short = (was: Memory, is: Memory, ms: number): string =>
  `memory over ${secs(ms)}: the thread had ${
    is.faults - was.faults
  } major page faults; ` +
  (was.waited == undefined || is.waited == undefined
    ? ''
    : `its cgroup waited ${secs(is.waited - was.waited)} for memory; `) +
  `machine-wide, ${mb(is.out - was.out)} swapped out, ${
    mb(is.in - was.in)
  } swapped in, ${is.stalls - was.stalls} stalls to free memory`
