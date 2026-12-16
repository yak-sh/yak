// The two strings that stand for a secret's value, and why there are two.
//
// The handle is what the graph keeps where a value was written: a random token,
// minted the first time a secret is written and kept for as long as it lives.
// Writing a new value — a rotation, a refreshed token — puts it behind the same
// handle. It is 256 random bits and says nothing about the value, so two
// secrets holding one value never share one. Anyone may read it: an agent, a
// config, a backup.
//
// The sentinel is what code that calls out is handed, and the only string a
// swap on the way out may ever replace with the value: the handle, hashed under
// the vault's salt. The salt never leaves the vault, so nobody reading the
// graph can compute a sentinel from a handle, and a bundle carrying handles
// around — a sync, an answer, a request that happens to quote one — is never
// swapped for a key by accident. It follows the handle, so it too survives a
// rotation.
//
// Each has its own prefix: how a reader tells a handle from a written value (a
// write carrying a handle is somebody writing back what they read, and changes
// nothing), and how a swap finds a sentinel in a request.

import { toBase64url } from '@yaks/fp'

/** What every handle starts with. */
export let PREFIX = 'yak_secret_'

/** What every sentinel starts with. */
export let SENTINEL = 'yak_sentinel_'

/** Whether a string is a handle rather than a value. */
export let isHandle = (s: string): boolean => s.startsWith(PREFIX)

/** A new handle: the prefix and 256 random bits. */
export let handle = (): string =>
  PREFIX + toBase64url(crypto.getRandomValues(new Uint8Array(32)))

// A vault keeps its salt, so importing its HMAC key is setup shared by every
// handle under it. Copy the bytes used for the import: callers can change a
// salt buffer, and that must select a new key even while an import is pending.
type Signing = {
  bytes: Uint8Array
  key: Promise<CryptoKey>
  sentinels: Map<string, Promise<string>>
}
let keys = new WeakMap<Uint8Array, Signing>()
let signing = (salt: Uint8Array): Signing => {
  let kept = keys.get(salt)
  if (
    kept && kept.bytes.length == salt.length &&
    kept.bytes.every((b, i) => b == salt[i])
  ) return kept
  let bytes = salt.slice()
  let key = crypto.subtle.importKey(
    'raw',
    bytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  let next = { bytes, key, sentinels: new Map<string, Promise<string>>() }
  keys.set(salt, next)
  return next
}

/** The sentinel for a handle, under a vault's salt. */
export let sentinel = async (
  salt: Uint8Array,
  handle: string,
): Promise<string> => {
  let state = signing(salt)
  let found = state.sentinels.get(handle)
  if (found) return await found
  // Only deterministic public stand-ins are remembered. The vault remains
  // authoritative for which handle exists and what credential it holds.
  let made = state.key.then((key) =>
    crypto.subtle.sign('HMAC', key, new TextEncoder().encode(handle))
  ).then((mac) => SENTINEL + toBase64url(new Uint8Array(mac)))
  if (state.sentinels.size >= 128) {
    state.sentinels.delete(state.sentinels.keys().next().value!)
  }
  state.sentinels.set(handle, made)
  made.catch(() => {
    if (state.sentinels.get(handle) == made) state.sentinels.delete(handle)
  })
  return await made
}

// A sentinel as it appears in text: the prefix and a SHA-256 in base64url.
let FOUND = new RegExp(`${SENTINEL}[\\w-]{43}`, 'g')

// The same sentinels found in bytes where they lie: a request body can be
// megabytes of image, and decoded to text to be searched, then encoded back,
// it took over ten times its size in heap (yak-model-v3, Dec 12).
let PREFIXED = new TextEncoder().encode(SENTINEL)
let LENGTH = PREFIXED.length + 43
let tail = (b: number) =>
  (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x5a) ||
  (b >= 0x61 && b <= 0x7a) || b == 0x5f || b == 0x2d
let spans = function* (bytes: Uint8Array) {
  let at = bytes.indexOf(PREFIXED[0])
  while (at >= 0 && at + LENGTH <= bytes.length) {
    let i = 1
    while (i < PREFIXED.length && bytes[at + i] == PREFIXED[i]) i++
    if (i == PREFIXED.length) { while (i < LENGTH && tail(bytes[at + i])) i++ }
    if (i == LENGTH) yield at
    at = bytes.indexOf(PREFIXED[0], at + (i == LENGTH ? LENGTH : 1))
  }
}
let at = (bytes: Uint8Array, start: number) =>
  String.fromCharCode(...bytes.subarray(start, start + LENGTH))

/** Every sentinel a text, or bytes read as they are, carries. */
export let sentinels = (text: string | Uint8Array): string[] =>
  typeof text == 'string'
    ? text.match(FOUND) ?? []
    : [...spans(text)].map((start) => at(text, start))

/** The text with each sentinel `values` has a value for replaced by it,
 * verbatim: the swap on the way out. */
export let swap = (text: string, values: Map<string, string>): string =>
  text.replace(FOUND, (s) => values.get(s) ?? s)

/** The bytes with each sentinel `values` has a value for replaced by its
 * UTF-8, verbatim, and every other byte as it was: the swap on the way out for
 * a body. Bytes with nothing to swap come back as they are, uncopied. */
export let swapBytes = (
  bytes: Uint8Array<ArrayBuffer>,
  values: Map<string, string>,
): Uint8Array<ArrayBuffer> => {
  let parts: Uint8Array<ArrayBuffer>[] = [], from = 0
  for (let start of spans(bytes)) {
    let value = values.get(at(bytes, start))
    if (value === undefined) continue
    parts.push(bytes.subarray(from, start), new TextEncoder().encode(value))
    from = start + LENGTH
  }
  if (!parts.length) return bytes
  parts.push(bytes.subarray(from))
  let out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let offset = 0
  for (let part of parts) out.set(part, offset), offset += part.length
  return out
}
