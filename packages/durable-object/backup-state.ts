// JSON representation of the values these objects keep in storage. Refuse
// rather than coerce an unfamiliar structured-clone value or a cyclic value.
import { fromBase64, toBase64 } from '@yaks/fp'

type Value =
  | null
  | boolean
  | number
  | string
  | ['undefined']
  | ['number' | 'bigint' | 'bytes' | 'buffer' | 'date', string]
  | ['array', Value[]]
  | ['object', [string, Value][]]

export type BackupSide = {
  format: 1
  kv: [string, Value][]
  alarm: number | null
}

let encode = (value: unknown, depth = 0): Value => {
  if (depth > 80) throw new Error('a backup KV value nests too deeply')
  if (value === undefined) return ['undefined']
  if (value === null || typeof value == 'string' || typeof value == 'boolean') {
    return value
  }
  if (typeof value == 'number') {
    return Object.is(value, -0)
      ? ['number', '-0']
      : Number.isFinite(value)
      ? value
      : ['number', String(value)]
  }
  if (typeof value == 'bigint') return ['bigint', String(value)]
  if (value instanceof Uint8Array) return ['bytes', toBase64(value)]
  if (value instanceof ArrayBuffer) {
    return ['buffer', toBase64(new Uint8Array(value))]
  }
  if (value instanceof Date) return ['date', String(value.getTime())]
  let nested = (v: unknown) => encode(v, depth + 1)
  if (Array.isArray(value)) return ['array', Array.from(value, nested)]
  if (
    typeof value == 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    return ['object', Object.entries(value).map(([k, v]) => [k, nested(v)])]
  }
  throw new Error('a backup KV value has an unsupported type')
}

let decode = (v: Value): unknown => {
  if (!Array.isArray(v)) return v
  switch (v[0]) {
    case 'undefined':
      return undefined
    case 'number':
      return Number(v[1])
    case 'bigint':
      return BigInt(v[1])
    case 'bytes':
      return fromBase64(v[1])
    case 'buffer':
      return new Uint8Array(fromBase64(v[1])).buffer
    case 'date':
      return new Date(Number(v[1]))
    case 'array':
      return v[1].map(decode)
    case 'object':
      return Object.fromEntries(v[1].map(([k, value]) => [k, decode(value)]))
    default:
      throw new Error('unknown backup KV value')
  }
}

export let backupValues = (
  kv: Iterable<[string, unknown]>,
): BackupSide['kv'] => {
  let entries: BackupSide['kv'] = [], bytes = 0, utf8 = new TextEncoder()
  for (let [key, value] of kv) {
    let entry: BackupSide['kv'][number] = [key, encode(value)]
    bytes += utf8.encode(JSON.stringify(entry)).byteLength
    if (bytes > 2 * 1024 * 1024) throw new Error('backup KV exceeds 2 MiB')
    entries.push(entry)
  }
  return entries
}

/** Restore values separately from arming the alarm. A quiet restore must not
 * run its old alarms until the restored network and effects are ready. */
export let backupState = (side: unknown): {
  kv: Map<string, unknown>
  alarm: number | null
} => {
  let s = side as BackupSide
  if (
    s?.format !== 1 || !Array.isArray(s.kv) ||
    !(s.alarm === null || Number.isSafeInteger(s.alarm))
  ) {
    throw new Error('invalid store backup side state')
  }
  return { kv: new Map(s.kv.map(([k, v]) => [k, decode(v)])), alarm: s.alarm }
}
