// Who wrote to storage around a held thread. A thread blocked in a write is
// often waiting on another process's writes, and once those end nothing says
// whose they were: Linux keeps only a running total for each live process
// (/proc/<pid>/io). So the totals are read as time passes and their growth is
// kept. ZFS also totals each dataset's writes, which shows a writer outside
// this container, whose process cannot be seen from here.
import * as disk from '@yaks/file/io'
import { type Ring, ring } from './ring.ts'

/** What one writer wrote. */
export type Wrote = { who: string; bytes: number }
/** The largest writers between two readings, `since` and `at` in ms since the
 * epoch: processes, ZFS datasets, and how many processes would not say. */
export type Writes = {
  since: number
  at: number
  by: Wrote[]
  sets: Wrote[]
  unread: number
}

/** A total since its writer started, and the process that started it. */
export type Total = { bytes: number; parent?: string }
type Totals = Map<string, Total>

let TOP = 6, NAME = 160

/** Four minutes of readings while blocked, one a second, and twenty while not:
 * a hold of a minute, and what was written in the minutes before it. */
export let writesLog = (buffer?: SharedArrayBuffer): Ring<Writes> =>
  ring(240, 4096, buffer)

/// grown(new Map([['7', { bytes: 5 }]]), new Map([['7', { bytes: 9 }], ['8', { bytes: 1 }]])) -> [['7', 4], ['8', 1]]
/// grown(new Map([['7', { bytes: 5 }], ['8', { bytes: 90, parent: '7' }]]), new Map([['7', { bytes: 97 }]])) -> [['7', 2]]
/** How far each total grew, largest first. Linux adds an ended process's
 * whole total to the parent that reaped it, so what was already counted for
 * the child is taken out of the parent's growth. */
export let grown = (was: Totals, is: Totals): [string, number][] => {
  let by = new Map<string, number>()
  for (let [key, { bytes }] of is) {
    let before = was.get(key)?.bytes ?? 0
    // A smaller total is another process under a reused pid.
    by.set(key, bytes < before ? bytes : bytes - before)
  }
  for (let [key, { bytes, parent }] of was) {
    let grew = parent == undefined || is.has(key) ? undefined : by.get(parent)
    if (grew != undefined && grew >= bytes) by.set(parent!, grew - bytes)
  }
  return [...by].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
}

/** The reads this takes, so a test hands it a /proc of its own. */
export type Proc = {
  read: (path: string) => string
  list: (path: string) => Iterable<string>
}

/** This machine's. */
export let proc: Proc = {
  read: disk.readTextFileSync,
  list: (path) => [...disk.readDirSync(path)].map((e) => e.name),
}

let attempt = <T>(fn: () => T): T | undefined => {
  try {
    return fn()
  } catch { /* it ended, or this platform has none */ }
}

let parentOf = ({ read }: Proc, pid: string) =>
  attempt(() => read(`/proc/${pid}/stat`).split(')').at(-1)!.split(' ')[2])

let processes = (from: Proc, was: Totals): { is: Totals; unread: number } => {
  let is: Totals = new Map(), unread = 0
  for (let pid of attempt(() => from.list('/proc')) ?? []) {
    if (!/^\d+$/.test(pid)) continue
    try {
      let text = from.read(`/proc/${pid}/io`)
      let bytes = Number(/^write_bytes: (\d+)$/m.exec(text)?.[1])
      if (!Number.isFinite(bytes)) continue
      let parent = was.get(pid)?.parent ?? parentOf(from, pid)
      is.set(pid, { bytes, parent })
    } catch (error) {
      if (disk.isPermissionDenied(error)) unread++
    }
  }
  return { is, unread }
}

let datasets = ({ read, list }: Proc): Totals => {
  let is: Totals = new Map(), root = '/proc/spl/kstat/zfs'
  for (let pool of attempt(() => list(root)) ?? []) {
    for (let set of attempt(() => list(`${root}/${pool}`)) ?? []) {
      if (!set.startsWith('objset-')) continue
      let text = attempt(() => read(`${root}/${pool}/${set}`)) ?? ''
      let name = /^dataset_name\s+\d+\s+(\S+)/m.exec(text)?.[1]
      let bytes = Number(/^nwritten\s+\d+\s+(\d+)/m.exec(text)?.[1])
      if (name && Number.isFinite(bytes)) is.set(name, { bytes })
    }
  }
  return is
}

/// command('/usr/bin/deno\0run\0-A\0--token=x\0/srv/bin/backup\0secret\0') -> 'deno /srv/bin/backup'
/// command('sleep\x0060\0') -> 'sleep'
/// command('deno\0run\0--config\0/srv/deno.json\0/srv/main.ts\0') -> 'deno /srv/main.ts'
/// command('send\0--token\0/k3y/abc\0') -> 'send'
/** A command line as its program and the script or absolute path it was first
 * given. Any other argument may hold a secret, and so may one after a bare
 * `--flag`, so a report leaves those out. */
export let command = (cmdline: string): string => {
  let [program, ...args] = cmdline.split('\0')
  let path = args.find((a, i) =>
    /^[^-=:\s][^=:\s]*$/.test(a) &&
    (/\.([cm]?[jt]s|py|rb|sh)$/.test(a) ||
      a.startsWith('/') && !/^--[^=]+$/.test(args[i - 1] ?? ''))
  )
  return [program.split(' ')[0].split('/').at(-1), path]
    .filter(Boolean).join(' ')
}

/** A process by its pid, its command and its cgroup, which names the service
 * or command run it belongs to: a dozen processes here are all `deno`. */
export let named = ({ read }: Proc, pid: string): string => {
  let said = command(attempt(() => read(`/proc/${pid}/cmdline`)) ?? '') ||
    attempt(() => read(`/proc/${pid}/comm`).trim()) || 'ended'
  let unit = attempt(() => read(`/proc/${pid}/cgroup`).trim())
    ?.split('/').at(-1)
  return `${pid} ${said.slice(0, NAME)}` +
    (unit ? ` in ${unit.slice(0, NAME)}` : '')
}

/** Reads the totals each time it is called and keeps what grew since the
 * last call in `log`. */
export let writesReader = (
  log: Ring<Writes>,
  now: () => number,
  from: Proc = proc,
): () => void => {
  let was: { at: number; is: Totals; sets: Totals } | undefined
  return () => {
    let at = now(), sets = datasets(from)
    let { is, unread } = processes(from, was?.is ?? new Map())
    if (was) {
      log.add({
        since: was.at,
        at,
        by: grown(was.is, is).slice(0, TOP)
          .map(([pid, bytes]) => ({ who: named(from, pid), bytes })),
        sets: grown(was.sets, sets).slice(0, TOP)
          .map(([who, bytes]) => ({ who: who.slice(0, NAME), bytes })),
        unread,
      })
    }
    was = { at, is, sets }
  }
}

let mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`
let seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

// A process can change its name between readings (exec), so its pid, the
// first word, is what its writes are added up by.
let total = (all: Wrote[]): Wrote[] => {
  let by = new Map<string, Wrote>()
  for (let { who, bytes } of all) {
    let key = who.split(' ')[0]
    by.set(key, { who, bytes: bytes + (by.get(key)?.bytes ?? 0) })
  }
  return [...by.values()].sort((a, b) => b.bytes - a.bytes).slice(0, TOP)
}

/** The largest writers from `start` to `end`, widened to the readings around
 * it: what filled a cache just before the hold is in it too. `self` is the pid
 * of the held process, and `since` an earlier time to count from. */
export let wrote = (
  log: Writes[],
  start: number,
  end: number,
  self?: string,
  since = start,
): string => {
  let kept = log.filter((w) => w.at > since && w.since < end)
  if (!kept.length) return 'storage writes: no readings during the gap'
  let from = kept[0].since, to = kept.at(-1)!.at
  let by = total(kept.flatMap((w) => w.by))
  let sets = total(kept.flatMap((w) => w.sets))
  let unread = kept.at(-1)!.unread
  return [
    `storage writes over ${seconds(to - from)}, from ${
      seconds(Math.abs(from - start))
    } ${from > start ? 'after' : 'before'} the hold began:`,
    ...by.map(({ who, bytes }) =>
      `${mb(bytes)} by ${who}` +
      (who.split(' ')[0] == self ? ' (this process)' : '')
    ),
    ...by.length ? [] : ['none by a process that can be read'],
    ...unread ? [`${unread} processes would not say what they wrote`] : [],
    ...sets.map(({ who, bytes }) => `${mb(bytes)} to ZFS dataset ${who}`),
  ].join('\n')
}
