// Whom a "database is locked" report names, over a /proc held in memory.
import * as disk from '@yaks/file/io'
import { equal, ok, test } from '@yaks/testing'
import { described } from '@yaks/tracker/report'
import { blame, holder } from './lock_holder.ts'
import type { Proc } from './stall_writes.ts'

let over = (files: Record<string, string>): Proc => ({
  read: (path) => ok(files[path]),
  list: () => [],
})
let locks = (pid: number, at: number) =>
  `1: POSIX  ADVISORY  READ 5 00:2e:19 124 124\n` +
  `2: POSIX  ADVISORY  WRITE 4 00:2e:88 120 120\n` +
  `3: POSIX  ADVISORY  WRITE ${pid} 00:2e:19 ${at} ${at}\n`
let files = {
  '/proc/locks': locks(7, 120),
  '/proc/7/cmdline': 'deno\0run\0/srv/yak.ts\0--token=hidden\0',
  '/proc/7/cgroup': '0::/user.slice/work.service\n',
  '/proc/7/stat': '7 (deno) D 1 7',
  '/proc/7/wchan': 'folio_wait',
  '/proc/7/schedstat': '1 1 1',
}

test('a locked database names the process writing to it and its wait', async () => {
  let error = Object.assign(new Error('database is locked'), {
    statement: 'begin immediate',
  })
  await blame(error, '/g.db', (db) => holder(db, over(files), () => 19))
  equal(
    described(error)?.cause,
    'Details: ' + JSON.stringify({
      statement: 'begin immediate',
      holder: '7 deno /srv/yak.ts in work.service, ' +
        'main thread D/folio_wait, on /g.db',
    }),
  )
})

test('a lock let go, a platform with no list and other errors name nobody', async () => {
  let free = over({ '/proc/locks': locks(7, 123) })
  equal(
    await holder('/g.db', free, () => 19),
    'none by the time of this report, on /g.db',
  )
  equal(await holder('/g.db', over({}), () => 19), undefined)
  let other = new Error('no such table')
  await blame(other, '/g.db', () => Promise.resolve('7'))
  equal('holder' in other, false)
})

test('a database reached through a symlink is looked up beside its own file', async () => {
  let dir = await disk.makeTempDir()
  try {
    disk.mkdirSync(`${dir}/disk`)
    disk.writeTextFileSync(`${dir}/disk/graph.db`, '')
    disk.writeTextFileSync(`${dir}/disk/graph.db-shm`, '')
    disk.symlinkSync(`${dir}/disk/graph.db`, `${dir}/link.db`)
    let { ino } = disk.statSync(`${dir}/disk/graph.db-shm`)
    let held = {
      ...files,
      '/proc/locks': `1: POSIX  ADVISORY  WRITE 7 00:2e:${ino} 120 120\n`,
    }
    equal(
      await holder(`${dir}/link.db`, over(held)),
      '7 deno /srv/yak.ts in work.service, main thread D/folio_wait, ' +
        `on ${dir}/link.db`,
    )
    disk.removeSync(`${dir}/disk/graph.db-shm`)
    ok((await holder(`${dir}/link.db`, over(held)))?.startsWith('unknown, on'))
  } finally {
    await disk.remove(dir, { recursive: true })
  }
})
