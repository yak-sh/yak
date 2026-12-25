// Who a stall report says wrote to storage, over a /proc held in memory.
import { equal, ok, test } from '@yaks/testing'
import { waitLog, watchHeld } from './stall_wait.ts'
import { type Proc, writesLog, writesReader, wrote } from './stall_writes.ts'

let denied = () => Object.assign(new Error('denied'), { code: 'EACCES' })

// A /proc over `files`; a file whose text is null is there but unreadable.
let over = (files: Record<string, string | null>): Proc => ({
  read: (path) => {
    if (files[path] === null) throw denied()
    return ok(files[path])
  },
  list: (path) => {
    let under = Object.keys(files).filter((f) => f.startsWith(path + '/'))
    return new Set(under.map((f) => f.slice(path.length + 1).split('/')[0]))
  },
})

let zfs = '/proc/spl/kstat/zfs/tank'
let set = (name: string, bytes: number) =>
  `name type data\ndataset_name 7 ${name}\nnwritten 4 ${bytes}\n`
let io = (bytes: number) => `wchar: 1\nwrite_bytes: ${bytes}\n`

let read = (steps: Record<string, string | null>[]) => {
  let files: Record<string, string | null> = {
    '/proc/7/stat': '7 (a (b) c) S 1 7',
    '/proc/7/cmdline': 'deno\0run\0/srv/serve.ts\0',
    '/proc/7/cgroup': '0::/user.slice/web.service\n',
    '/proc/8/stat': '8 (cp) S 7 8',
    '/proc/8/cmdline': '/bin/cp\0--key=hidden\0/data/a.db\0/data/b.db\0',
    '/proc/8/cgroup': '0::/user.slice/backup.scope\n',
    '/proc/9/io': null,
  }
  let at = 0, log = writesLog()
  let take = writesReader(log, () => at, over(files))
  for (let step of steps) {
    Object.assign(files, step)
    take()
    at += 5000
  }
  return log.read()
}

test('a stall names the processes and datasets that wrote around it, largest first', () => {
  let log = read([
    {
      '/proc/7/io': io(900e6),
      '/proc/8/io': io(0),
      [`${zfs}/objset-1`]: set('tank/a', 0),
      [`${zfs}/objset-2`]: set('tank/other', 0),
    },
    { '/proc/7/io': io(901e6), '/proc/8/io': io(300e6) },
    {
      '/proc/8/io': io(500e6),
      [`${zfs}/objset-1`]: set('tank/a', 501e6),
      [`${zfs}/objset-2`]: set('tank/other', 2e9),
    },
  ])
  equal(wrote(log, 2000, 9000, '7').split('\n'), [
    'storage writes over 10.0 s, from 2.0 s before the hold began:',
    '500.0 MB by 8 cp /data/a.db in backup.scope',
    '1.0 MB by 7 deno /srv/serve.ts in web.service (this process)',
    '1 processes would not say what they wrote',
    '2000.0 MB to ZFS dataset tank/other',
    '501.0 MB to ZFS dataset tank/a',
  ])
})

test('writes outside the hold are left out, and missing readings are said', () => {
  let log = read([
    { '/proc/7/io': io(0) },
    { '/proc/7/io': io(80e6) },
    {},
  ])
  ok(wrote(log, 5000, 10_000).includes('none by a process that can be read'))
  equal(
    wrote(log, 20_000, 30_000),
    'storage writes: no readings during the gap',
  )
})

test('a hold of over a minute still names who wrote before it began', () => {
  let log = writesLog()
  for (let at = 1000; at <= 130_000; at += 1000) {
    let by = at <= 60_000 ? [{ who: '8 cp', bytes: 1e6 }] : []
    log.add({ since: at - 1000, at, by, sets: [], unread: 0 })
  }
  let said = (since?: number) =>
    wrote(log.read(), 65_000, 130_000, '7', since).split('\n')
  equal(said()[1], 'none by a process that can be read')
  equal(said(10_000), [
    'storage writes over 120.0 s, from 55.0 s before the hold began:',
    '50.0 MB by 8 cp',
  ])
})

test('writes are read every five seconds, and every second while blocked', () => {
  let at = 0, taken: number[] = [], fire = () => {}, state = 'S/ep_poll'
  let log = waitLog(), see = () => {}
  watchHeld('7/task/7', log, writesLog(), {
    now: () => at,
    take: () => taken.push(at / 1000),
    tick: (fn) => (fire = fn, () => {}),
    watch: (_, to) => (see = () => void to.add({ at, state }), () => {}),
  })
  for (let second = 1; second <= 12; second++) {
    at = second * 1000
    if (second == 7) state = 'D/cv_wait_common'
    if (second == 10) state = 'S/ep_poll'
    see()
    fire()
  }
  equal(taken, [0, 5, 7, 8, 9])
  equal(log.read().length, 12)
})
