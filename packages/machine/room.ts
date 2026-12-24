// A machine's room: available memory and CPU, I/O and memory pressure.
// Read them in one control call and judge them with pure functions. Work
// asks its {@link admitter} first and waits for room when it does not fit,
// so the machine can finish what it already started.

import type { ComputerTransport } from './workspace.ts'
import { localConnector } from './connectors.ts'
import { applicationSlice } from '@yaks/process/isolate'
import { quote } from './workspace.ts'

/** What a machine has room for: the bytes it could give without swapping,
 * and the share of the last ten seconds some task waited
 * for memory (PSI `some avg10`, a percentage). On Linux it also carries the
 * share of the last minute some task waited for CPU or disk I/O. */
export type Room = {
  available: number
  pressure: number
  cpuPressure?: number
  ioPressure?: number
}

/** What one more run needs of a machine, and how long a run admitted holds a
 * reservation before the machine's own reading counts it. */
export type Need = {
  /** bytes a run takes at its peak */
  memory: number
  /** the memory pressure (PSI `some avg10`) at or past which nothing starts */
  pressure: number
  /** the sustained CPU pressure (PSI `some avg60`) that defers starts */
  cpuPressure?: number
  /** the sustained disk I/O pressure (PSI `some avg60`) that defers starts */
  ioPressure?: number
  /** ms a run admitted is reserved for: it starts small and grows */
  settle: number
}

/** An agent run on the box holds 0.3 to 0.6 GB, and its test runs add to that
 * for a while (T-1463 measured 3.6 GB at p90 when tests were heavier). Each
 * start reserves this much until the readings carry its growth. */
export let NEED: Need = {
  memory: 1.5 * 1024 ** 3,
  pressure: 10,
  cpuPressure: 30,
  ioPressure: 20,
  settle: 120_000,
}

/** Read the machine's pressure, then its memory, in one control call. The
 * cgroup mount root covers the container. Host I/O pressure also covers work
 * outside it, such as Proxmox snapshots on the same disk. */
export let SCRIPT = `cgroup=/sys/fs/cgroup
wait_pressure() {
  label="$1"
  file="$2"
  if [ -r "$file" ] && read -r kind ten minute rest 2>/dev/null <"$file"; then
    case "$kind:$minute" in
      some:avg60=*) printf '%s: %s\\n' "$label" "\${minute#avg60=}" ;;
    esac
  fi
}
for resource in cpu io; do
  path="$cgroup/$resource.pressure"
  [ -r "$path" ] || path="/proc/pressure/$resource"
  wait_pressure "$resource" "$path"
done
if [ -r "$cgroup/io.pressure" ]; then
  wait_pressure io /proc/pressure/io
fi
pressure=$(cat "$cgroup/memory.pressure" 2>/dev/null) || pressure=''
case "$pressure" in
  'some avg10='*) printf '%s\\n' "$pressure" ;;
  *) cat /proc/pressure/memory || exit ;;
esac
if read -r limit 2>/dev/null <"$cgroup/memory.max" &&
   read -r current 2>/dev/null <"$cgroup/memory.current"; then
  printf 'CgroupMemory: %s %s\\n' "$limit" "$current"
fi
cat /proc/meminfo || exit`

// Slice capacity follows its capped ancestors. The parent can be short of
// room even when the slice could grow into its own cap.
let sliceRoom = (slice: string): string => `
group=$(systemctl --user show --property=ControlGroup --value ${
  quote(slice)
} 2>/dev/null)
[ -n "$group" ] || exit 0
while [ -n "$group" ]; do
  path="$cgroup$group"
  if read -r limit <"$path/memory.max" && read -r used <"$path/memory.current"; then
    awk -v limit="$limit" -v used="$used" '
      $1 == "inactive_file" { cache = $2 }
      $1 == "file_dirty" || $1 == "file_writeback" { dirty += $2 }
      END {
        clean = cache > dirty ? cache - dirty : 0
        if (limit != "max") printf "SliceMemory: %.0f\\n", limit - used + clean
      }
    ' "$path/memory.stat"
    sed -n 's/^some avg10=\\([^ ]*\\) .*/SlicePressure: \\1/p' "$path/memory.pressure"
  fi
  wait_pressure cpu "$path/cpu.pressure"
  wait_pressure io "$path/io.pressure"
  group=\${group%/*}
done`

let mem = (text: string, field: string): number | undefined => {
  let kb = text.match(new RegExp(`^${field}:[ \\t]+(\\d+) kB$`, 'm'))
  if (kb) return Number(kb[1]) * 1024
}

let available = (text: string): number => {
  let reported = mem(text, 'MemAvailable')
  if (reported != null) return reported
  let free = mem(text, 'MemFree')
  if (free != null) {
    let cache = (mem(text, 'Buffers') ?? 0) + (mem(text, 'Cached') ?? 0)
    return free + Math.max(0, cache - (mem(text, 'Shmem') ?? 0))
  }
  let group = text.match(/^CgroupMemory: (max|\d+) (\d+)$/m)
  let total = mem(text, 'MemTotal')
  let limit = group && group[1] != 'max' ? Number(group[1]) : total
  if (group && limit != null) return Math.max(0, limit - Number(group[2]))
  if (total != null) return 0
  throw new Error('Machine memory reading is missing')
}

/** Read a machine's room from what {@link SCRIPT} prints. */
export let roomOf = (text: string): Room => {
  let some = text.match(/^some[ \t]+avg10=(\d+(?:\.\d+)?)(?:[ \t]|$)/m)
  if (!some) {
    throw new Error('Machine memory pressure (PSI some avg10) is missing')
  }
  let limits = [...text.matchAll(/^SliceMemory: (-?\d+)$/gm)]
  let pressures = [...text.matchAll(/^SlicePressure: (\d+(?:\.\d+)?)$/gm)]
  let wait = (resource: 'cpu' | 'io') => {
    let readings = [
      ...text.matchAll(new RegExp(`^${resource}: (\\d+(?:\\.\\d+)?)$`, 'gm')),
    ]
    if (readings.length) {
      return Math.max(...readings.map(([, value]) => Number(value)))
    }
  }
  let cpuPressure = wait('cpu'), ioPressure = wait('io')
  return {
    available: Math.max(
      0,
      Math.min(available(text), ...limits.map(([, bytes]) => Number(bytes))),
    ),
    pressure: Math.max(
      Number(some[1]),
      ...pressures.map(([, pressure]) => Number(pressure)),
    ),
    ...cpuPressure == null ? {} : { cpuPressure },
    ...ioPressure == null ? {} : { ioPressure },
  }
}

/** Read a computer's room, optionally within a systemd user slice. */
export let room = async (
  transport: ComputerTransport,
  slice?: string,
): Promise<Room> =>
  roomOf(await transport.execute(slice ? SCRIPT + sliceRoom(slice) : SCRIPT))

/**
 * What a machine lacks for one more run, with `held` runs admitted but not
 * yet grown; nothing where it fits.
 *
 * ```ts
 * import { lacks } from '@yaks/machine/room'
 *
 * let r = { available: 9 * 1024 ** 3, pressure: 0, ioPressure: 25 }
 * console.assert(lacks(r) == 'disk I/O pressure is 25%, its limit 20%')
 * console.assert(lacks({ ...r, ioPressure: 5 }) == undefined)
 * ```
 */
export let lacks = (
  r: Room,
  need: Need = NEED,
  held = 0,
): string | undefined => {
  let over = (what: string, at = 0, limit = Infinity) =>
    at < limit ? undefined : `${what} pressure is ${at}%, its limit ${limit}%`
  let gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1)
  let left = r.available - held * need.memory
  return over('memory', r.pressure, need.pressure) ??
    over('CPU', r.cpuPressure, need.cpuPressure) ??
    over('disk I/O', r.ioPressure, need.ioPressure) ??
    (left >= need.memory
      ? undefined
      : `${gb(left)} GB of memory is free and a run needs ${gb(need.memory)}`)
}

/** Whether one more run fits, with `held` runs admitted but not yet grown. */
export let fits = (r: Room, need: Need = NEED, held = 0): boolean =>
  !lacks(r, need, held)

/** Read the room left for a start, reserving its need for `settle` ms if it
 * fits. Calls are answered in order so a burst sees its own reservations. */
export let reserving = (
  read: () => Promise<Room>,
  need: Need = NEED,
  now: () => number = Date.now,
): () => Promise<Room> => {
  let held: number[] = []
  let turn: Promise<unknown> = Promise.resolve()
  let reserve = async () => {
    let room = await read()
    let t = now()
    held = held.filter((at) => t - at < need.settle)
    let remaining = {
      ...room,
      available: Math.max(0, room.available - held.length * need.memory),
    }
    if (fits(remaining, need)) held.push(t)
    return remaining
  }
  return () => {
    let answer = turn.then(reserve)
    turn = answer.catch(() => {})
    return answer
  }
}

/**
 * Whether a run can start now, with room reserved for recent starts.
 *
 * ```ts
 * import { admitter } from '@yaks/machine/room'
 *
 * let admit = admitter(() =>
 *   Promise.resolve({ available: 9 * 1024 ** 3, pressure: 0 })
 * )
 * console.assert(await admit() && await admit() && !await admit())
 * ```
 */
export let admitter = (
  read: () => Promise<Room>,
  need: Need = NEED,
  now: () => number = Date.now,
): () => Promise<boolean> => {
  let reserve = reserving(read, need, now)
  return async () => fits(await reserve(), need)
}

/** The room of the computer this process runs on. */
export let hereRoom = async (slice?: string): Promise<Room> =>
  room(await localConnector().connect('local://'), slice)

/** The {@link admitter} of the computer this process runs on. */
export let here = (need: Need = NEED): () => Promise<boolean> =>
  admitter(hereRoom, need)

/** The room in the systemd slice that holds managed runs. */
export let managedRoom = (): Promise<Room> => hereRoom(applicationSlice)
