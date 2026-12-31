// A separate isolate can see the main thread's kernel wait while that thread
// cannot run a timer. Shared memory keeps its evidence available immediately
// when the held tick resumes, before any queued worker message is delivered.
import * as disk from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { writers } from './locks.ts'
import { type Ring, ring } from './ring.ts'
import { type Memory, memoryNow, short } from './stall_memory.ts'
import { type Writes, writesLog, writesReader, wrote } from './stall_writes.ts'
import { synced } from './stall_zfs.ts'

let epoch = () => performance.timeOrigin + performance.now()

/** What decides whether ZFS holds a write until its next sync: it does once
 * `dirty`, the bytes not yet on disk, passes half of `target`, the size its
 * cache aims for. `held` counts the writes held that way since boot, and
 * `quota` those held because a dataset's quota had no room for the unwritten
 * bytes, which ZFS counts there at many times their size. `delayed` counts the
 * writes slowed, each by a little, because much was already unwritten. */
export type Zfs = {
  target: number
  dirty: number
  held: number
  quota: number
  delayed: number
}
export type WaitSample = {
  at: number
  state: string
  cpu?: number
  wait?: number
  zfs?: Zfs
  memory?: Memory
  /** while it sleeps: the databases it has open that another process is
   * writing to, each with that process */
  locks?: string[]
}
export type WaitLog = Ring<WaitSample>

/** Four minutes of 4 Hz samples, bounded even if the main thread never runs. */
export let waitLog = (buffer?: SharedArrayBuffer): WaitLog =>
  ring(1024, 1024, buffer)

// A thread asleep on a timer, as SQLite's busy handler waits for a lock, and
// how much of a sample its slot has room to say of who holds one.
let SLEEP = 'S/hrtimer_nanosleep'
let LOCKS = 3, LOCK = 240

// /proc reports syscall numbers and register contents. On these Linux ABIs,
// decode only the clock selector: keep pointers and the other arguments out
// of reports. SQLite's busy handler (libc nanosleep) and Rust's thread sleep
// can have the same wait channel but use different clocks on this box.
let sleepClock = (call: string, arch: string): string | undefined => {
  let [number, clock] = call.trim().split(/\s+/, 2)
  let clockNanosleep = arch == 'x64' ? '230' : arch == 'arm64' ? '115' : ''
  if (!clockNanosleep || number != clockNanosleep) return
  if (clock == '0x0') return 'CLOCK_REALTIME'
  if (clock == '0x1') return 'CLOCK_MONOTONIC'
}

// One wait channel can stand for unrelated waits: ZFS parks a thread in
// cv_wait_common both for its own sync and for the write throttle that another
// process's writes bring on. The call the thread is in tells them apart.
let CALLS: Record<string, Record<string, string>> = {
  x64: {
    0: 'read',
    1: 'write',
    17: 'pread64',
    18: 'pwrite64',
    74: 'fsync',
    75: 'fdatasync',
    77: 'ftruncate',
    87: 'unlink',
    263: 'unlinkat',
  },
  arm64: {
    35: 'unlinkat',
    46: 'ftruncate',
    63: 'read',
    64: 'write',
    67: 'pread64',
    68: 'pwrite64',
    82: 'fsync',
    83: 'fdatasync',
  },
}

// Linux gives -1 for a thread blocked outside any call: it touched memory that
// was not there, and waits for the page.
let blockedCall = (call: string, arch: string): string | undefined => {
  let [number] = call.trim().split(/\s+/, 1)
  return number == '-1' ? 'page fault' : CALLS[arch]?.[number]
}

let kstat = (text: string, name: string): number =>
  Number(text.match(new RegExp(`^${name}\\s+\\d+\\s+(\\d+)`, 'm'))?.[1])

let zfsNow = async (
  read: (path: string) => Promise<string>,
): Promise<Zfs | undefined> => {
  try {
    let [arc, tx] = await Promise.all(
      ['arcstats', 'dmu_tx'].map((name) => read(`/proc/spl/kstat/zfs/${name}`)),
    )
    let zfs = {
      target: kstat(arc, 'c'),
      dirty: kstat(arc, 'anon_size'),
      held: kstat(tx, 'dmu_tx_dirty_throttle'),
      quota: kstat(tx, 'dmu_tx_quota'),
      delayed: kstat(tx, 'dmu_tx_dirty_delay'),
    }
    return Object.values(zfs).every(Number.isFinite) ? zfs : undefined
  } catch { /* no ZFS here, or not readable: the wait is still evidence */ }
}

/** One kernel observation. stat's command may contain spaces or parentheses;
 * its final closing parenthesis ends it. Linux reports scheduler times in ns. */
export let kernelWait = async (
  place: string,
  read: (path: string) => Promise<string> = disk.readTextFile,
  arch: string = system.build.arch,
): Promise<Omit<WaitSample, 'at'>> => {
  try {
    let [stat, wchan, sched] = await Promise.all(
      ['stat', 'wchan', 'schedstat'].map((name) =>
        read(`/proc/${place}/${name}`)
      ),
    )
    let state = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0]
    let [cpu, wait] = sched.trim().split(/\s+/).map(Number)
    if (!state || !Number.isFinite(cpu) || !Number.isFinite(wait)) {
      throw new Error('malformed /proc thread sample')
    }
    let channel = wchan.trim() || 'unknown'
    let detail: string | undefined
    let sleeping = state == 'S' && channel == 'hrtimer_nanosleep'
    if (sleeping || state == 'D') {
      // These reads are not atomic: a thread can move between them. Keep
      // the original wait channel when no supported clock or call is visible.
      try {
        let call = await read(`/proc/${place}/syscall`)
        detail = sleeping ? sleepClock(call, arch) : blockedCall(call, arch)
      } catch { /* the wait channel is still evidence */ }
    }
    let zfs = state == 'D' && /cv_|dmu_tx/.test(channel)
      ? await zfsNow(read)
      : undefined
    return {
      state: `${state}/${channel}${detail ? ` (${detail})` : ''}`,
      cpu: cpu / 1e6,
      wait: wait / 1e6,
      ...zfs && { zfs },
    }
  } catch (error) {
    return { state: `sampling failed: ${String(error).slice(0, 180)}` }
  }
}

let ticking = (fn: () => void, ms: number) => {
  let timer = system.setInterval(fn, ms)
  system.unrefTimer(timer)
  return () => system.clearInterval(timer)
}

/** The worker's timer boundary. Slow reads never queue another sampling pass. */
export let watchWait = (
  place: string,
  log: WaitLog,
  {
    read = disk.readTextFile,
    now = epoch,
    tick = ticking,
    locked = writers,
    memory = () => memoryNow(place),
  }: {
    read?: (path: string) => Promise<string>
    now?: () => number
    tick?: (fn: () => void, ms: number) => () => void
    locked?: (pid: string) => string[]
    memory?: () => Memory | undefined
  } = {},
): () => void => {
  let active = false, closed = false
  let sample = async () => {
    if (active || closed) return
    active = true
    try {
      let value = await kernelWait(place, read)
      if (closed) return
      let at = now()
      // The holder leaves the lock list once it commits, so the list is read
      // while the thread sleeps.
      let locks = value.state.startsWith(SLEEP)
        ? locked(place.split('/')[0]).slice(0, LOCKS)
          .map((said) => said.slice(0, LOCK))
        : []
      // A slot has no room for both, and a thread asleep on a lock is not
      // short of memory.
      let more = locks.length ? { locks } : { memory: memory() }
      let kept = log.add({ at, ...value, ...more })
      if (!kept) log.add({ at, ...value })
    } finally {
      active = false
    }
  }
  void sample()
  let stop = tick(() => void sample(), 250)
  return () => {
    closed = true
    stop()
  }
}

/** Watches `place` and, beside it, who writes to storage: a reading every five
 * seconds, and every second while the thread is blocked. A reading of 250
 * processes takes about 10 ms of CPU. */
export let watchHeld = (
  place: string,
  log: WaitLog,
  writes: Ring<Writes>,
  {
    now = epoch,
    tick = ticking,
    take = writesReader(writes, now),
    watch = watchWait,
  }: {
    now?: () => number
    tick?: (fn: () => void, ms: number) => () => void
    take?: () => void
    watch?: (place: string, log: WaitLog) => () => void
  } = {},
): () => void => {
  let blocked = false, last = now()
  take()
  let unwatch = watch(place, {
    ...log,
    add: (sample) => {
      blocked = sample.state.startsWith('D/')
      return log.add(sample)
    },
  })
  let stop = tick(() => {
    if (!blocked && now() - last < 5000) return
    last = now()
    take()
  }, 1000)
  return () => {
    unwatch()
    stop()
  }
}

let seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

let range = (bytes: number[]) =>
  [Math.min(...bytes), Math.max(...bytes)]
    .map((n) => (n / 1e9).toFixed(2)).join('–') + ' GB'

// From the last reading before the hold, so that what the observer missed while
// it was starved too is counted, to `now`, else the last reading in it.
let shortage = (
  samples: WaitSample[],
  start: number,
  end: number,
  now?: Memory,
): string[] => {
  let read = samples.flatMap(({ at, memory }) =>
    memory && at <= end ? [{ at, memory }] : []
  )
  let was = read.findLast((s) => s.at <= start) ?? read[0]
  let is = now ? { at: end, memory: now } : read.at(-1)
  return was && is && is.at > was.at
    ? [short(was.memory, is.memory, is.at - was.at)]
    : []
}

/** Coverage and the six most frequent waits, including where in the gap they
 * occurred. A sampling worker starved too leaves a visible coverage gap.
 * `now` is a reading of memory taken at `end`. */
export let waits = (
  samples: WaitSample[],
  start: number,
  end: number,
  now?: Memory,
): string => {
  let memory = shortage(samples, start, end, now)
  let kept = samples.filter((s) => s.at >= start && s.at <= end)
  if (!kept.length) {
    return ['kernel wait sampling: no observations during the gap', ...memory]
      .join('\n')
  }
  let groups = new Map<string, { count: number; first: number; last: number }>()
  let last = start, gap = 0
  for (let sample of kept) {
    gap = Math.max(gap, sample.at - last)
    last = sample.at
    let group = groups.get(sample.state)
    if (group) {
      group.count++
      group.last = sample.at
    } else {
      groups.set(sample.state, { count: 1, first: sample.at, last: sample.at })
    }
  }
  gap = Math.max(gap, end - last)
  let lines = [
    `kernel wait sampling: ${kept.length} observations, largest unsampled interval ${
      seconds(gap)
    }`,
  ]
  let first = kept[0], final = kept.at(-1)!
  if (
    first.cpu != undefined && final.cpu != undefined &&
    first.wait != undefined && final.wait != undefined
  ) {
    lines.push(
      `sampled scheduler: CPU ${
        seconds(final.cpu - first.cpu)
      }, runnable wait ${seconds(final.wait - first.wait)}`,
    )
  }
  for (
    let [state, group] of [...groups].sort((a, b) => b[1].count - a[1].count)
      .slice(0, 6)
  ) {
    lines.push(
      `${group.count} observations ${seconds(group.first - start)}–${
        seconds(group.last - start)
      }: ${state}`,
    )
  }
  lines.push(...memory)
  let locks = new Map<string, number[]>()
  for (let { at, locks: held = [] } of kept) {
    for (let said of held) locks.set(said, [...locks.get(said) ?? [], at])
  }
  for (let [said, at] of [...locks].sort((a, b) => b[1].length - a[1].length)) {
    lines.push(
      `write lock held while it slept, ${at.length} observations ${
        seconds(at[0] - start)
      }–${seconds(at.at(-1)! - start)}: ${said}`,
    )
  }
  let zfs = kept.flatMap((s) => s.zfs ?? [])
  if (zfs.length) {
    let rose = (name: 'held' | 'quota' | 'delayed') =>
      `${zfs.at(-1)![name] - zfs[0][name]} (${zfs.at(-1)![name]} since boot)`
    lines.push(
      `ZFS while blocked: cache target ${
        range(zfs.map((z) => z.target))
      }, unwritten ${range(zfs.map((z) => z.dirty))} (writes are held past ` +
        `half the target); pool-wide meanwhile, writes held for that: ${
          rose('held')
        }, for a quota: ${rose('quota')}, slowed: ${rose('delayed')}`,
    )
  }
  if (groups.size > 6) {
    lines.push(`${groups.size - 6} other wait states omitted`)
  }
  return lines.join('\n')
}

/** What the observing worker is told: the thread to watch, and the memory its
 * two histories are kept in. */
export type Watched = {
  place: string
  buffer: SharedArrayBuffer
  writes: SharedArrayBuffer
}
type WaitWorker = {
  postMessage: (data: Watched) => void
  terminate: () => void
  onerror: ((error: ErrorEvent) => void) | null
}
export type WaitSampler = {
  take: (ms: number) => string | undefined
  close: () => void
}

/** Start one independent observer for this process's main thread. */
export let waitSampler = (
  place: string | undefined,
  {
    worker = () =>
      new Worker(new URL('./stall_wait_worker.ts', import.meta.url).href, {
        type: 'module',
      }),
    now = epoch,
    memory = () => place ? memoryNow(place) : undefined,
  }: {
    worker?: () => WaitWorker
    now?: () => number
    memory?: () => Memory | undefined
  } = {},
): WaitSampler => {
  if (!place) {
    return {
      take: () => 'kernel wait sampling unavailable: no /proc thread path',
      close: () => {},
    }
  }
  let log = waitLog(),
    writes = writesLog(),
    running: WaitWorker | undefined,
    failed: string | undefined
  try {
    running = worker()
    running.onerror = (error) => {
      error.preventDefault()
      failed = error.message
    }
    running.postMessage({ place, buffer: log.buffer, writes: writes.buffer })
  } catch (error) {
    failed = String(error)
    running?.terminate()
    running = undefined
  }
  return {
    take: (ms) => {
      let end = now(), zfs = synced(ms)
      return [waits(log.read(), end - ms, end, memory()), ...zfs.lines]
        .join('\n') +
        '\n' +
        wrote(
          writes.read(),
          end - ms,
          end,
          place.split('/')[0],
          end - zfs.since,
        ) +
        (failed ? `\nwait worker failed: ${failed}` : '')
    },
    close: () => {
      running?.terminate()
      running = undefined
    },
  }
}
