// The box can hold a read that its query would not: it keeps the read's
// worker waiting for a CPU, or keeps the disk so busy that the few pages the
// read needs take seconds. Every reader waiting then sees the same incident,
// so it is reported once per box incident, with who was using the CPU or the
// disk, and never as each read's own slowness.
import * as disk from '@yaks/file/io'
import * as system from '@yaks/process/system'

let WINDOW = 30_000
let SAMPLE = 1000

let pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

let children = async (path: string): Promise<string[]> => {
  let out: string[] = []
  try {
    for await (let entry of disk.readDir(path)) {
      if (entry.isDirectory) out.push(`${path}/${entry.name}`)
    }
  } catch { /* A transient scope can end between samples. */ }
  return out
}

/** What each of `units` used over one sample, ranked: the units that used any,
 * the four that used most. `use` says one unit's amount. */
let ranked = (
  units: string[],
  before: number[],
  after: number[],
  use: (amount: number) => string,
): string[] =>
  units.map((unit, i) => ({
    unit: unit.slice(unit.lastIndexOf('/') + 1),
    used: after[i] - before[i],
  })).filter(({ used }) => used > 0).sort((a, b) => b.used - a.used)
    .slice(0, 4).map(({ unit, used }) => `${unit} (${use(used)})`)

let cpuUsage = (path: string) =>
  disk.readTextFile(`${path}/cpu.stat`).then(
    (text) => Number(/^usage_usec (\d+)$/m.exec(text)?.[1]),
    () => NaN,
  )

// Sample only after a measured scheduler delay. Systemd's cgroup counters
// include every descendant of a unit, including its short-lived subprocesses.
let cpuSample = async () => {
  let group = /^0::(.*)$/m.exec(await disk.readTextFile('/proc/self/cgroup'))
    ?.[1].match(/^.*?\/user@\d+\.service(?:\/|$)/)?.[0].replace(/\/$/, '')
  if (!group) return 'CPU attribution unavailable for this cgroup'
  let root = `/sys/fs/cgroup${group}`
  let scopes = (await children(root)).filter((path) =>
    !path.endsWith('/init.scope')
  )
  let units = (await Promise.all(
    scopes.map((path) => path.endsWith('.slice') ? children(path) : [path]),
  )).flat()
  let before = await Promise.all(units.map(cpuUsage))
  let at = performance.now()
  await pause(SAMPLE)
  let after = await Promise.all(units.map(cpuUsage))
  return cpuConsumers(units, before, after, performance.now() - at)
}

export let cpuConsumers = (
  units: string[],
  before: number[],
  after: number[],
  ms: number,
): string => {
  let top = ranked(
    units,
    before.map((usec) => usec / 1e6),
    after.map((usec) => usec / 1e6),
    (cpu) => `${cpu.toFixed(2)} CPU s`,
  )
  return top.length
    ? `Top local cgroups over the next ${(ms / 1000).toFixed(1)} s: ` +
      top.join(', ')
    : 'No local cgroup CPU use could be attributed after the delay'
}

/** What a process has moved to and from storage, in bytes, and the unit it
 * runs in; undefined for one this user cannot read or that has ended. */
let processIo = async (pid: string) => {
  try {
    let [io, cgroup] = await Promise.all([
      disk.readTextFile(`/proc/${pid}/io`),
      disk.readTextFile(`/proc/${pid}/cgroup`),
    ])
    let bytes = (name: string) =>
      Number(new RegExp(`^${name}: (\\d+)$`, 'm').exec(io)?.[1])
    return {
      unit: /^0::(.*)$/m.exec(cgroup)?.[1] ?? `pid ${pid}`,
      bytes: bytes('read_bytes') + bytes('write_bytes'),
    }
  } catch {
    return undefined
  }
}

let ioByUnit = async (pids: string[]) => {
  let units = new Map<string, number>()
  for (let io of await Promise.all(pids.map(processIo))) {
    if (io && Number.isFinite(io.bytes)) {
      units.set(io.unit, (units.get(io.unit) ?? 0) + io.bytes)
    }
  }
  return units
}

// The units' io.stat is not kept below the slices, so a unit's disk use is
// the sum of its processes' (/proc/<pid>/io): what they moved to and from
// storage, page cache hits left out.
let diskSample = async () => {
  let pids: string[] = []
  for await (let entry of disk.readDir('/proc')) {
    if (/^\d+$/.test(entry.name)) pids.push(entry.name)
  }
  let before = await ioByUnit(pids)
  let at = performance.now()
  await pause(SAMPLE)
  let after = await ioByUnit(pids)
  let units = [...after.keys()].filter((unit) => before.has(unit))
  return diskConsumers(
    units,
    units.map((unit) => before.get(unit)!),
    units.map((unit) => after.get(unit)!),
    performance.now() - at,
  )
}

export let diskConsumers = (
  units: string[],
  before: number[],
  after: number[],
  ms: number,
): string => {
  let top = ranked(
    units,
    before,
    after,
    (bytes) => `${(bytes / 1e6).toFixed(1)} MB`,
  )
  return top.length
    ? `Top local units by disk over the next ${(ms / 1000).toFixed(1)} s: ` +
      top.join(', ')
    : 'No local disk use could be attributed after the delay'
}

// All serving processes (including two during handover) share this stamp.
// Keep the inode so a new observer always locks the same file.
let claim = (name: string) => async (at: number) => {
  let runtime = system.env.get('XDG_RUNTIME_DIR')
  if (!runtime) return undefined
  let path = `${runtime}/yak-${name}`
  let file = await disk.open(path, { create: true, write: true, mode: 0o600 })
  try {
    await file.lock(true)
    let last = Number(await disk.readTextFile(path))
    if (at <= last) return false
    await disk.writeTextFile(path, String(at))
    return at - last >= WINDOW
  } finally {
    file.close()
  }
}

/** What one kind of starvation is: what its report says, and how it finds
 * who was using what the read waited for. */
export type Starvation = {
  name: string
  fault: string
  said: string
  sample: () => Promise<string>
}

export let cpuKind: Starvation = {
  name: 'CPUStarvation',
  fault: 'box:cpu-starvation',
  said: 'The box kept a read worker waiting for a CPU',
  sample: cpuSample,
}

export let diskKind: Starvation = {
  name: 'DiskStarvation',
  fault: 'box:disk-starvation',
  said: 'The box kept the disk too busy to serve a read worker',
  sample: diskSample,
}

/** Reports `kind` once per box incident: a reader that sees it again within
 * 30 s, or after another process reported it, says nothing. */
export let starvationWatch = (
  kind: Starvation,
  {
    now = Date.now,
    reserve = claim(kind.fault.slice(kind.fault.indexOf(':') + 1)),
    sample = kind.sample,
  }: {
    now?: () => number
    reserve?: (at: number) => Promise<boolean | undefined>
    sample?: () => Promise<string>
  } = {},
) => {
  let seen = -Infinity, checked = -Infinity
  return async (evidence: string, report: (error: Error) => void) => {
    let at = now()
    let quiet = at - seen >= WINDOW
    seen = at
    if (at - checked < SAMPLE) return
    checked = at
    let dedup = await reserve(at).catch(() => undefined)
    if (!(dedup ?? quiet)) return
    let activity = await sample().catch(() => 'attribution unavailable')
    report(Object.assign(
      new Error(kind.said, { cause: new Error(`${evidence}\n${activity}`) }),
      { name: kind.name, fault: kind.fault },
    ))
  }
}

export let cpuStarvation = starvationWatch(cpuKind)
export let diskStarvation = starvationWatch(diskKind)
