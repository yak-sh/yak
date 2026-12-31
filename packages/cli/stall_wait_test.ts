import { equal, ok, test } from '@yaks/testing'
import { writers } from './locks.ts'
import { memoryNow } from './stall_memory.ts'
import {
  kernelWait,
  waitLog,
  waits,
  waitSampler,
  watchWait,
} from './stall_wait.ts'

let sample = (at: number, state = 'D/io_schedule') => ({
  at,
  state,
  cpu: at / 10,
  wait: at / 20,
})

test('kernel observations name the wait and scheduler counters of the given thread', async () => {
  let files: Record<string, string> = {
    '/proc/12/task/13/stat': '13 (a command (with spaces)) D 12 0 0',
    '/proc/12/task/13/wchan': 'io_schedule\n',
    '/proc/12/task/13/schedstat': '150000000 25000000 3\n',
  }
  equal(
    await kernelWait('12/task/13', (path) => Promise.resolve(ok(files[path]))),
    {
      state: 'D/io_schedule',
      cpu: 150,
      wait: 25,
    },
  )
  equal(
    await kernelWait('gone', () => Promise.reject(new Error('missing thread'))),
    {
      state: 'sampling failed: Error: missing thread',
    },
  )
})

test('timed sleep samples record only the clock, when the ABI is known', async () => {
  let place = '12/task/13'
  let observe = (arch: string, syscall?: string) =>
    kernelWait(place, (path) => {
      let files: Record<string, string> = {
        [`/proc/${place}/stat`]: '13 (a command) S 12 0 0',
        [`/proc/${place}/wchan`]: 'hrtimer_nanosleep\n',
        [`/proc/${place}/schedstat`]: '150000000 25000000 3\n',
        ...syscall ? { [`/proc/${place}/syscall`]: syscall } : {},
      }
      return files[path] == undefined
        ? Promise.reject(new Error('permission denied'))
        : Promise.resolve(files[path])
    }, arch)
  equal(await observe('x64', '230 0x0 0x0 0x1234 0x5678\n'), {
    state: 'S/hrtimer_nanosleep (CLOCK_REALTIME)',
    cpu: 150,
    wait: 25,
  })
  equal(
    (await observe('arm64', '115 0x1 0x0 0x1234')).state,
    'S/hrtimer_nanosleep (CLOCK_MONOTONIC)',
  )
  for (
    let [arch, call] of [
      ['x64', undefined],
      ['x64', 'running'],
      ['x64', '0 0x1'],
      ['x64', '230 0x2'],
      ['riscv64', '115 0x1'],
    ] as const
  ) {
    equal((await observe(arch, call)).state, 'S/hrtimer_nanosleep')
  }
})

test('a blocked thread names the call it is in, without its arguments', async () => {
  let place = '12/task/13'
  let observe = async (arch: string, syscall?: string) =>
    (await kernelWait(place, (path) => {
      let files: Record<string, string> = {
        [`/proc/${place}/stat`]: '13 (a command) D 12 0 0',
        [`/proc/${place}/wchan`]: 'cv_wait_common\n',
        [`/proc/${place}/schedstat`]: '150000000 25000000 3\n',
        ...syscall ? { [`/proc/${place}/syscall`]: syscall } : {},
      }
      return files[path] == undefined
        ? Promise.reject(new Error('permission denied'))
        : Promise.resolve(files[path])
    }, arch)).state
  equal(await observe('x64', '74 0xd 0x0 0x1234\n'), 'D/cv_wait_common (fsync)')
  equal(
    await observe('x64', '18 0xd 0x5678 0x1000\n'),
    'D/cv_wait_common (pwrite64)',
  )
  equal(await observe('arm64', '82 0xd'), 'D/cv_wait_common (fsync)')
  equal(await observe('x64', '9999 0xd'), 'D/cv_wait_common')
  equal(await observe('x64'), 'D/cv_wait_common')
})

test('a thread blocked in ZFS carries what its write throttle reads', async () => {
  let files: Record<string, string> = {
    '/proc/12/task/13/stat': '13 (a command) D 12 0 0',
    '/proc/12/task/13/wchan': 'cv_wait_common\n',
    '/proc/12/task/13/schedstat': '150000000 25000000 3\n',
    '/proc/12/task/13/syscall': '18 0xd 0x5678 0x1000\n',
    '/proc/spl/kstat/zfs/arcstats':
      'name type data\nc_min 4 1\nc   4 3400000000\nanon_size 4 2200000000\n',
    '/proc/spl/kstat/zfs/dmu_tx':
      'name type data\ndmu_tx_dirty_throttle 4 148\ndmu_tx_quota 4 293\ndmu_tx_dirty_delay 4 70\n',
  }
  let seen = await kernelWait(
    '12/task/13',
    (path) => Promise.resolve(ok(files[path])),
    'x64',
  )
  equal(seen.zfs, {
    target: 3.4e9,
    dirty: 2.2e9,
    held: 148,
    quota: 293,
    delayed: 70,
  })
  let log = waitLog()
  log.add({ at: 1000, ...seen })
  equal(log.read(), [{ at: 1000, ...seen }])
  ok(
    waits(log.read(), 0, 2000).includes(
      'cache target 3.40–3.40 GB, unwritten 2.20–2.20 GB',
    ),
  )
  log.add({ at: 1250, ...seen, zfs: { ...ok(seen.zfs), quota: 325 } })
  ok(
    waits(log.read(), 0, 2000).includes(
      'held for that: 0 (148 since boot), for a quota: 32 (325 since boot), slowed: 0 (70 since boot)',
    ),
  )
})

test('a wait for a ZFS write reads its counters whichever channel names it', async () => {
  let files: Record<string, string> = {
    '/proc/12/task/13/stat': '13 (deno) D 12 0 0',
    '/proc/12/task/13/wchan': 'dmu_tx_wait\n',
    '/proc/12/task/13/schedstat': '1 1 1\n',
    '/proc/spl/kstat/zfs/arcstats': 'c 4 5\nanon_size 4 6\n',
    '/proc/spl/kstat/zfs/dmu_tx':
      'dmu_tx_dirty_throttle 4 1\ndmu_tx_quota 4 2\ndmu_tx_dirty_delay 4 3\n',
  }
  let seen = await kernelWait(
    '12/task/13',
    (path) => Promise.resolve(ok(files[path])),
  )
  equal(seen.zfs, { target: 5, dirty: 6, held: 1, quota: 2, delayed: 3 })
})

test('the shared wait history retains the newest observations within its bound', () => {
  let writer = waitLog(), reader = waitLog(writer.buffer)
  for (let at = 0; at < 1100; at++) writer.add(sample(at))
  let kept = reader.read()
  equal(kept.length, 1024)
  equal(kept[0], sample(76))
  equal(kept.at(-1), sample(1099))
})

test('wait evidence excludes other intervals and exposes missing observer coverage', () => {
  let said = waits(
    [
      sample(0, 'old'),
      sample(1000),
      sample(1250),
      sample(4000, 'R/0'),
      sample(5000, 'later'),
    ],
    1000,
    4500,
  )
  ok(!said.includes('old'))
  ok(!said.includes('later'))
  ok(said.includes('3 observations, largest unsampled interval 2.8 s'))
  ok(said.includes('2 observations 0.0 s–0.3 s: D/io_schedule'))
  ok(said.includes('CPU 0.3 s, runnable wait 0.1 s'))
  equal(
    waits([], 0, 1000),
    'kernel wait sampling: no observations during the gap',
  )
})

test('a held main thread reads the independent observer without waiting for its messages', () => {
  let owned: ReturnType<typeof waitLog> | undefined, stopped = 0
  let worker = {
    onerror: null as ((error: ErrorEvent) => void) | null,
    postMessage: (
      { place, buffer }: { place: string; buffer: SharedArrayBuffer },
    ) => {
      equal(place, '12/task/13')
      owned = waitLog(buffer)
    },
    terminate: () => {
      stopped++
    },
  }
  let observer = waitSampler('12/task/13', {
    worker: () => worker,
    now: () => 2000,
  })
  ok(owned).add(sample(1250))
  ok(observer.take(1000)?.includes('D/io_schedule'))
  let failure = new ErrorEvent('error', {
    message: 'observer failed',
    cancelable: true,
  })
  ok(worker.onerror)(failure)
  ok(failure.defaultPrevented)
  ok(observer.take(1000)?.includes('wait worker failed: observer failed'))
  observer.close()
  observer.close()
  equal(stopped, 1)
})

test('unavailable and failed observers leave an explanation in the stall', () => {
  ok(waitSampler(undefined).take(1000)?.includes('no /proc thread path'))
  let observer = waitSampler('12/task/13', {
    worker: () => {
      throw new Error('cannot start')
    },
  })
  ok(observer.take(1000)?.includes('wait worker failed: Error: cannot start'))
  observer.close()
})

test('a sleeping thread names who holds the write lock of a database it has open', async () => {
  let files: Record<string, string> = {
    '/proc/12/task/12/stat': '12 (deno) S 1 0 0',
    '/proc/12/task/12/wchan': 'hrtimer_nanosleep\n',
    '/proc/12/task/12/schedstat': '150000000 25000000 3\n',
    '/proc/locks': '1: POSIX  ADVISORY  WRITE 7 00:2e:19 120 120\n' +
      '2: POSIX  ADVISORY  WRITE 12 00:2e:20 120 120\n',
    '/proc/7/cmdline': 'deno\0run\0/srv/yak.ts\0--token=hidden\0',
    '/proc/7/cgroup': '0::/user.slice/work.service\n',
  }
  let from = { read: (path: string) => ok(files[path]), list: () => [] }
  let open = (): [string, number][] => [['/cache', 19], ['/own', 20]]
  let log = waitLog()
  let added = Promise.withResolvers<void>()
  let stop = watchWait('12/task/12', {
    ...log,
    add: (value) => {
      let kept = log.add(value)
      added.resolve()
      return kept
    },
  }, {
    read: (path) => Promise.resolve(ok(files[path])),
    now: () => 1000,
    tick: () => () => {},
    locked: (pid) => writers(pid, from, open),
  })
  await added.promise
  stop()
  let said = waits(log.read(), 0, 2000)
  ok(said.includes(
    'write lock held while it slept, 1 observations 1.0 s–1.0 s: ' +
      '/cache by 7 deno /srv/yak.ts in work.service',
  ))
  ok(!said.includes('/own'))
  ok(!said.includes('hidden'))
})

test('a thread blocked outside any call is said to wait for a page', async () => {
  let files: Record<string, string> = {
    '/proc/12/task/13/stat': '13 (deno) D 12 0 0',
    '/proc/12/task/13/wchan': 'rq_qos_wait\n',
    '/proc/12/task/13/schedstat': '1 1 1\n',
    '/proc/12/task/13/syscall': '-1 0x7ffe0000 0x55d00000\n',
  }
  let { state } = await kernelWait(
    '12/task/13',
    (path) => Promise.resolve(ok(files[path])),
    'x64',
  )
  equal(state, 'D/rq_qos_wait (page fault)')
})

test('a hold for want of memory says so, though its observer was starved too', () => {
  let files: Record<string, string> = {}
  let from = { read: (path: string) => ok(files[path]), list: () => [] }
  let reading = (faults: number, pages: number, us: number) => {
    files = {
      '/proc/12/task/13/stat': `13 (a (b) c) D 1 2 3 4 5 6 7 8 ${faults} 10`,
      '/proc/12/task/13/cgroup': '0::/user.slice/work.service\n',
      '/proc/vmstat': `pswpin ${pages}\npswpout ${pages * 2}\n` +
        `allocstall_normal ${faults}\nallocstall_movable 1\n`,
      '/sys/fs/cgroup/user.slice/work.service/memory.pressure':
        `some avg10=0.00 avg60=0.00 avg300=0.00 total=${us}\n` +
        'full avg10=0.00 avg60=0.00 avg300=0.00 total=1\n',
    }
    return memoryNow('12/task/13', from)
  }
  let owned: ReturnType<typeof waitLog> | undefined
  let observer = waitSampler('12/task/13', {
    worker: () => ({
      onerror: null,
      postMessage: ({ buffer }: { buffer: SharedArrayBuffer }) =>
        owned = waitLog(buffer),
      terminate: () => {},
    }),
    now: () => 10_000,
    memory: () => reading(48, 1000, 6_500_000),
  })
  ok(owned).add({ ...sample(1900), memory: reading(8, 0, 500_000) })
  let said = ok(observer.take(8000))
  ok(said.includes('no observations during the gap'))
  ok(said.includes(
    'memory over 8.1 s: the thread had 40 major page faults; its cgroup ' +
      'waited 6.0 s for memory; machine-wide, 8.2 MB swapped out, 4.1 MB ' +
      'swapped in, 40 stalls to free memory',
  ))
  observer.close()
})

test('memory is told where the platform keeps no pressure, and left out where it keeps nothing', () => {
  let files: Record<string, string> = {
    '/proc/7/stat': '7 (deno) S 1 2 3 4 5 6 7 8 9 10',
    '/proc/vmstat': 'pswpin 1\npswpout 2\n',
  }
  let from = { read: (path: string) => ok(files[path]), list: () => [] }
  equal(memoryNow('7', from), { faults: 9, out: 2, in: 1, stalls: 0 })
  equal(memoryNow('8', from), undefined)
})
