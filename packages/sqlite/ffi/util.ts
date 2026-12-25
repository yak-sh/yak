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

// EDQUOT, by platform.
let QUOTA = Deno.build.os == 'darwin' ? 69 : 122

/** A failure's message with which file operation failed and the system's
 * reason: a full disk, a spent quota and a failing device all read "disk I/O
 * error" without it. SQLite says a disk is full only for ENOSPC. A filesystem
 * at its quota, as a ZFS dataset at its `refquota`, answers EDQUOT, and is as
 * full to whoever writes there. */
export let described = (
  message: string,
  code: number,
  errno: number,
): string => {
  if (!SYSTEM.includes(code & 0xff)) return message
  let why = `(SQLite code ${code}, errno ${errno})`
  return errno == QUOTA
    ? `database or disk is full: its filesystem is at its quota ${why}`
    : `${message} ${why}`
}

/** `message`, {@link described} by the last failure on `db`. */
export let caused = (db: Deno.PointerValue, message: string): string =>
  described(message, sqlite3_extended_errcode(db), sqlite3_system_errno(db))

export function unwrap(code: number, db?: Deno.PointerValue): void {
  if (code === SQLITE3_OK || code === SQLITE3_DONE) return
  if (code === SQLITE3_MISUSE) {
    throw new SqliteError(code, 'SQLite3 API misuse')
  } else if (db !== undefined) {
    const errmsg = sqlite3_errmsg(db)
    if (errmsg === null) throw new SqliteError(code)
    throw new Error(caused(db, Deno.UnsafePointerView.getCString(errmsg)))
  } else {
    throw new SqliteError(
      code,
      Deno.UnsafePointerView.getCString(sqlite3_errstr(code)!),
    )
  }
}

export const buf = Deno.UnsafePointerView.getArrayBuffer

export const readCstr = Deno.UnsafePointerView.getCString
