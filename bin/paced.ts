// Copy stdin to stdout at no more than a given number of bytes a second:
//
//   bin/paced.ts <bytes per second> [--settle]
//
// bin/backup reads and writes the NVMe mirror through it. ZFS does a pool's
// I/O in its own kernel threads, so the cgroup caps bin/limits sets (io.max on
// a block device) never reach it, and ZFS holds every writer on the pool once
// one has dirtied more than the disks take. Unpaced, the nightly backup's page
// stream held both yak-work servers' commits 20-47 s in cv_wait_common
// (bace8585). A pipe that waits paces its producer too, so pacing a page
// stream also paces the reads behind it.
//
// The rate alone is not enough: a mirror's slower disk can fall behind it. What
// is written during a slow sync waits for the next, which is then slower still.
// On 2026-12-31 a copy at 30 MiB/s met a 70 s sync, and yak work's commit held
// the graph's write lock for 65 s of it (55a3b8b7). With --settle, nothing is
// written while a sync has run for SLOW ms. Every sync lets its first SLOW ms
// through, so a pool that is always behind slows a copy and never stops it.
// bin/copy-db asks for this. The nightly backup does not: it has a time limit,
// and stages on another disk.
import { syncing } from '../packages/cli/stall_zfs.ts'

let SLOW = 2000, LOOK = 250
let sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/// wait(0, 1000, 0) -> 0
/// wait(5000, 1000, 2000) -> 3000
/// wait(5000, 1000, 9000) -> 0
/** The ms to wait once `sent` bytes have gone `elapsed` ms into a run paced
 * at `rate` bytes a second. */
export let wait = (sent: number, rate: number, elapsed: number): number =>
  Math.max(0, sent / rate * 1000 - elapsed)

/// credit(0, 0, 1000, 500) -> 0
/// credit(0, 1000, 1000, 10_000) -> 8000
/// credit(8000, 1000, 1000, 9000) -> 8000
/** When the run counts as having started, `from`, moved forward so a producer
 * that paused earns at most a second of burst when it resumes. */
export let credit = (
  from: number,
  sent: number,
  rate: number,
  now: number,
): number => Math.max(from, now - 1000 - sent / rate * 1000)

/** Waits until no pool sync has run for SLOW ms. */
export let settled = async (
  running: () => number = syncing,
  pause: (ms: number) => Promise<void> = sleep,
): Promise<void> => {
  while (running() >= SLOW) await pause(LOOK)
}

if (import.meta.main) {
  let rate = Number(Deno.args[0]), settle = Deno.args[1] == '--settle'
  if (!(rate > 0)) {
    console.error('usage: bin/paced.ts <bytes per second> [--settle]')
    Deno.exit(2)
  }
  let buffer = new Uint8Array(1 << 20)
  let from = performance.now(), sent = 0, looked = -LOOK
  while (true) {
    let n = await Deno.stdin.read(buffer)
    if (n == null) break
    if (settle && performance.now() - looked >= LOOK) {
      await settled()
      looked = performance.now()
    }
    for (let at = 0; at < n;) {
      at += await Deno.stdout.write(buffer.subarray(at, n))
    }
    let now = performance.now()
    from = credit(from, sent, rate, now)
    sent += n
    let ms = wait(sent, rate, now - from)
    if (ms >= 10) await sleep(ms)
  }
}
