// A failure the operating system caused says which one.
import { equal, test } from '@yaks/testing'
import { assertThrows } from '@std/assert'
import { Database } from './ffi/mod.ts'
import { described } from './ffi/util.ts'

let db = new Database(':memory:')
test('a file that cannot be opened names the SQLite code and the errno', () => {
  let e = assertThrows(
    () => db.exec("attach '/no-such-directory/x.db' as other"),
    Error,
    'unable to open database',
  )
  // 14 is SQLITE_CANTOPEN; 2 is ENOENT.
  if (!/\(SQLite code 14, errno 2\)$/.test(e.message)) throw e
})
test('any other failure keeps its own words', () => {
  let e = assertThrows(() => db.exec('select * from missing'), Error)
  if (e.message != 'no such table: missing') throw e
})
test('a filesystem at its quota reads as a full disk', () => {
  let quota = Deno.build.os == 'darwin' ? 69 : 122
  // 778 is SQLITE_IOERR_WRITE, 14 SQLITE_CANTOPEN, 5 EIO.
  for (let code of [778, 14]) {
    equal(
      described('disk I/O error', code, quota),
      'database or disk is full: its filesystem is at its quota ' +
        `(SQLite code ${code}, errno ${quota})`,
    )
  }
  equal(
    described('disk I/O error', 778, 5),
    'disk I/O error (SQLite code 778, errno 5)',
  )
  equal(described('no such table: a', 1, quota), 'no such table: a')
})
