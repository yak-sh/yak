// The box's live trim watches the same ZFS transaction groups as the merge.
import { sleep } from '@yaks/fp'

export let LIVE = '/mnt/yak-bulk/graph/yak.db'
let TXGS = '/proc/spl/kstat/zfs/nvme-mirror/txgs'
let MIB = 1024 * 1024

export let syncing = (text: string): string | undefined => {
  let lines = text.trim().split('\n')
  if (!/^txg\s+birth\s+state\s/.test(lines.shift() ?? '')) {
    throw new Error('cannot read the pool sync state')
  }
  return lines.map((line) => line.trim().split(/\s+/))
    .find((row) => row[2] == 'S')?.[0]
}

export let watchWith = ({
  now,
  read,
  probe,
  wait,
  tell,
}: {
  now: () => number
  read: () => { sync?: string; wal: number; hold: boolean }
  probe: () => Promise<boolean>
  wait: (ms: number) => Promise<void>
  tell: (message: string) => void
}): () => Promise<boolean> => {
  let sampled = -Infinity, probed = -Infinity, sized = -Infinity
  let group: string | undefined, since = 0, paused = false
  let lastWal = 0, growth = 0, stopped = false
  let stop = (why: string) => {
    tell(`stop: ${why}`)
    stopped = true
    return false
  }
  return async () => {
    if (stopped) return false
    while (now() - sampled >= 250 || paused) {
      let at = sampled = now()
      let { sync, wal, hold } = read()
      if (!hold) return stop('the database hold is absent')
      if (wal > 256 * MIB) return stop(`write-ahead log reached ${wal} bytes`)
      if (at - sized >= 1000) {
        sized = at
        growth = wal > 64 * MIB && wal > lastWal ? growth + 1 : 0
        lastWal = wal
        if (growth >= 3) return stop('write-ahead log keeps growing')
      }
      if (at - probed >= 10_000) {
        probed = at
        if (!await probe()) return stop('a box command failed or took over 1 s')
      }
      if (sync != group) {
        group = sync
        since = at
        if (paused) tell('resume: the long pool sync ended')
        paused = false
      }
      if (!sync || at - since < 5000) return true
      if (!paused) tell(`pause: pool sync ${sync} is still running after 5 s`)
      paused = true
      await wait(250)
    }
    return true
  }
}

let size = (path: string) => {
  try {
    return Deno.statSync(path).size
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return -1
    throw e
  }
}

export let watch = (file: string): () => Promise<boolean> =>
  watchWith({
    now: () => performance.now(),
    read: () => ({
      sync: syncing(Deno.readTextFileSync(TXGS)),
      wal: size(`${file}-wal`),
      hold: size(`${file}-hold`) >= 0,
    }),
    probe: async () => {
      let start = performance.now()
      let child = new Deno.Command('timeout', {
        args: ['--kill-after=1s', '1s', 'git', 'status', '--porcelain', '-uno'],
        stdout: 'null',
        stderr: 'null',
      }).spawn()
      return (await child.status).success && performance.now() - start < 1000
    },
    wait: (ms) => sleep(ms),
    tell: (message) => console.error(new Date().toISOString(), message),
  })
