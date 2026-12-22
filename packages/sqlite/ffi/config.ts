import { sqlitePath } from '../sqlitepath.ts'

let options = {
  SQLITE_DBCONFIG_ENABLE_FKEY: 1002,
  SQLITE_DBCONFIG_ENABLE_LOAD_EXTENSION: 1005,
  SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE: 1006,
  SQLITE_DBCONFIG_DQS_DDL: 1014,
}

export type ConfigOption = keyof typeof options

let bind = () => {
  if (Deno.build.os == 'darwin' && Deno.build.arch == 'aarch64') {
    // Apple Silicon passes the variadic int and pointer on the stack.
    // Fill the six remaining argument registers in Deno's fixed FFI signature
    // so the flag and result pointer occupy their two stack slots.
    let { sqlite3_db_config: config } = Deno.dlopen(sqlitePath, {
      sqlite3_db_config: {
        parameters: [
          'pointer',
          'i32',
          'u64',
          'u64',
          'u64',
          'u64',
          'u64',
          'u64',
          'i32',
          'pointer',
        ],
        result: 'i32',
      },
    }).symbols
    return (db: Deno.PointerValue, option: number, flag: number) =>
      config(db, option, 0n, 0n, 0n, 0n, 0n, 0n, flag, null)
  }
  let { sqlite3_db_config: config } = Deno.dlopen(sqlitePath, {
    sqlite3_db_config: {
      parameters: ['pointer', 'i32', 'i32', 'pointer'],
      result: 'i32',
    },
  }).symbols
  return (db: Deno.PointerValue, option: number, flag: number) =>
    config(db, option, flag, null)
}

let setting: ReturnType<typeof bind> | undefined

/** Turn a boolean SQLite connection option on or off. */
export let configure = (
  db: Deno.PointerValue,
  option: ConfigOption,
  on: boolean,
): void => {
  let code = (setting ??= bind())(db, options[option], on ? 1 : 0)
  if (code) throw new Error(`SQLite refused ${option} (${code})`)
}
