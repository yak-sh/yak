// A failure the operating system caused says which one.
import { test } from '@yaks/testing'
import { assertThrows } from '@std/assert'
import { Database } from './ffi/mod.ts'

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
