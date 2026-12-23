// What a tool's arguments are written in and read with: the schema of a
// string or an integer, a required string, a flag, a file's bytes, and the
// refusal that names what was wrong. A tool on any host takes its arguments
// through these, so each says them the same way.
import { CallError, type RefusalText } from './errors.ts'

/**
 * A refusal: the caller asked for something this tool will not do, and the
 * sentence says why. The runner records it as `refusal{code}` and reports
 * nothing (@yaks/tools `CallError`); anything else a tool throws is a defect,
 * mailed as an incident. The codes are few on purpose: `arguments` (what was
 * passed is malformed), `access` (not this caller's to do), `missing` (no such
 * thing), `conflict` (the thing is not in a state for this), `limit` (a plan,
 * ceiling or rate says no), `unavailable` (switched off where this runs).
 */
export let refuse = (code: string, text: string | RefusalText): CallError =>
  new CallError(code, text)

// The code a store's refusal carries, by its status; a 4xx not named here is
// something malformed in what was asked.
let STATUS: Record<number, string> = {
  401: 'access',
  403: 'access',
  404: 'missing',
  409: 'conflict',
  413: 'limit',
  429: 'limit',
}

/** What a door answered, as a throwable: a 4xx is its refusal of what the
 * caller asked, and anything else is ours to fix. */
export let rejected = (status: number, text: string): Error =>
  status < 500
    ? refuse(STATUS[status] ?? 'arguments', text)
    : Object.assign(new Error(text), { status })

/** A string argument's schema. */
export let str = (
  description: string,
): { type: 'string'; description: string } => ({ type: 'string', description })

/** An integer argument's schema, zero up to the largest safe integer. */
export let SAFE_NONNEGATIVE: {
  type: 'integer'
  minimum: number
  maximum: number
} = {
  type: 'integer',
  minimum: 0,
  maximum: Number.MAX_SAFE_INTEGER,
}
/** {@link SAFE_NONNEGATIVE} from one. */
export let SAFE_POSITIVE: {
  type: 'integer'
  minimum: number
  maximum: number
} = {
  ...SAFE_NONNEGATIVE,
  minimum: 1,
}

/** Whether `value` is an integer within the bounds. */
export let integerIn = (
  value: unknown,
  { minimum, maximum }: { minimum: number; maximum: number },
): value is number =>
  typeof value == 'number' && Number.isInteger(value) &&
  value >= minimum && value <= maximum

/** A required, non-empty string argument, or the refusal naming it. */
export let text = (v: unknown, what: string): string => {
  if (typeof v != 'string' || !v) {
    throw refuse('arguments', `${what} is required`)
  }
  return v
}

/** A boolean argument, as a boolean or its word. */
export let flag = (v: unknown, what: string): boolean => {
  if (typeof v == 'boolean') return v
  if (v === 'true') return true
  if (v === 'false') return false
  throw refuse('arguments', `${what}: true or false`)
}

// A file's bytes, from either encoding of them (T-34263): `content` is the
// text an app is almost always made of, and `base64` is what a file that is
// not text arrives as — the `.wasm` an app's worker imports, a picture. One
// of the two; naming neither is the `content` refusal, since text is what a
// model reaching for this tool means.
export let bytesOf = (
  f: Record<string, unknown>,
  at = '',
): Uint8Array<ArrayBuffer> => {
  if (f.base64 == null) {
    return new TextEncoder().encode(
      text(f.content, `${at}content`),
    ) as Uint8Array<ArrayBuffer>
  }
  // Wrapped at some width is still base64: a model that pretty-prints a long
  // string has not made a mistake, and `atob` would refuse the newlines.
  let sent = text(f.base64, `${at}base64`).replace(/\s+/g, '')
  try {
    return Uint8Array.from(atob(sent), (c) => c.charCodeAt(0))
  } catch {
    throw refuse('arguments', `${at}base64: not base64`)
  }
}

/** An entity's id, as a UUID. */
export let EID: RegExp =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
