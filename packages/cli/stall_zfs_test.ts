// Which syncs a stall names, over a /proc held in memory.
import { equal, ok, test } from '@yaks/testing'
import type { Proc } from './stall_writes.ts'
import { synced, syncing } from './stall_zfs.ts'

let s = 1e9
// Read 100 s after the clock's zero.
let files: Record<string, string> = {
  '/proc/spl/kstat/zfs/dmu_tx': `18 1 0x01 13 3536 7 ${
    100 * s
  }\nname type data`,
  '/proc/spl/kstat/zfs/tank/txgs': [
    'txg birth state ndirty nread nwritten reads writes otime qtime wtime stime',
    `1 ${10 * s} C 1 1 1 1 1 ${5 * s} 0 0 ${9 * s}`,
    `2 ${80 * s} C 1 780000000 157000000 1 1 ${5 * s} 0 0 ${6 * s}`,
    `3 ${85 * s} C 1 1 1 1 1 ${6 * s} 0 0 ${s / 10}`,
    `4 ${91 * s} S 0 0 0 0 0 ${5 * s} 0 0 0`,
    `5 ${96 * s} O 0 0 0 0 0 0 0 0 0`,
  ].join('\n'),
}
let from: Proc = {
  read: (path) => ok(files[path]),
  list: () => ['arcstats', 'tank'],
}

test('a stall names the slow ZFS syncs that overlap it, and one still running', () => {
  equal(synced(14_000, from), {
    since: 20_000,
    lines: [
      'ZFS syncs of tank during the hold: 3, 2 of 1 s or more; ' +
      '6.0 s from -1.0 s, pool read 780.0 MB and wrote 157.0 MB; ' +
      '4.0 s from 10.0 s, still running',
    ],
  })
})

test('a machine without ZFS adds nothing to a stall', () => {
  equal(synced(14_000, { read: () => ok(undefined), list: () => [] }), {
    lines: [],
    since: 14_000,
  })
})

test('the sync still running is timed, and a machine without ZFS has none', () => {
  equal(syncing(from), 4000)
  equal(syncing({ read: () => ok(undefined), list: () => [] }), 0)
})
