import { SQLITE3_DONE, SQLITE3_MISUSE, SQLITE3_OK } from './constants.ts'
import ffi from './ffi.ts'

const {
  sqlite3_errmsg,
  sqlite3_errstr,
  sqlite3_extended_errcode,
  sqlite3_system_errno,
} = ffi

export const encoder = new TextEncoder()

export function toCString(str: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(str + '\0')
}

export function isObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null
}

export class SqliteError extends Error {
  override name = 'SqliteError'

  constructor(
    public code: number = 1,
    message: string = 'Unknown Error',
  ) {
    super(`${code}: ${message}`)
  }
}

// SQLITE_IOERR and SQLITE_CANTOPEN: the failures the operating system caused.
let SYSTEM = [10, 14]

// Which file operation failed, and the system's reason: a full disk, a spent
// quota and a failing device all read "disk I/O error" without it.
export let cause = (db: Deno.PointerValue): string => {
  let code = sqlite3_extended_errcode(db)
  return SYSTEM.includes(code & 0xff)
    ? ` (SQLite code ${code}, errno ${sqlite3_system_errno(db)})`
    : ''
}

export function unwrap(code: number, db?: Deno.PointerValue): void {
  if (code === SQLITE3_OK || code === SQLITE3_DONE) return
  if (code === SQLITE3_MISUSE) {
    throw new SqliteError(code, 'SQLite3 API misuse')
  } else if (db !== undefined) {
    const errmsg = sqlite3_errmsg(db)
    if (errmsg === null) throw new SqliteError(code)
    throw new Error(Deno.UnsafePointerView.getCString(errmsg) + cause(db))
  } else {
    throw new SqliteError(
      code,
      Deno.UnsafePointerView.getCString(sqlite3_errstr(code)!),
    )
  }
}

export const buf = Deno.UnsafePointerView.getArrayBuffer

export const readCstr = Deno.UnsafePointerView.getCString
