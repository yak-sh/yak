import { type Clock, system } from '@yaks/fp'
import { hasher } from './sha256.ts'

// A file is read a MiB at a time, a multiple of 64, so only the last read
// leaves part of a block over. Every part the door asks for is a whole number
// of MiB, so the state after each MiB is the state some part starts from.
let MIB = 1024 * 1024

/** The digest and the hash state at each whole MiB, for resuming parts. */
export type FileHash = { sha: string; states: string[] }

let hashed = async (blob: Blob, signal?: AbortSignal): Promise<FileHash> => {
  let hash = hasher()
  let states = [hash.end()]
  for (let at = 0; at < blob.size; at += MIB) {
    signal?.throwIfAborted()
    let bytes = new Uint8Array(await blob.slice(at, at + MIB).arrayBuffer())
    hash.add(bytes)
    if (bytes.length == MIB) states.push(hash.end())
  }
  return { sha: hash.end(blob.size), states }
}

/** The SHA-256 address of a file, read in bounded pieces. */
export let digest = async (blob: Blob): Promise<string> =>
  (await hashed(blob)).sha

/** The blob door's upload receipt. */
export type Uploaded = {
  eid: string
  attachment: string
  url: string
  mime: string
  bytes: number
  w?: number
  h?: number
}

/** Call an upload route relative to the app's API and decode its answer. */
export type Ask = (path: string, init: RequestInit) => Promise<unknown>
export type Again = <T>(call: () => Promise<T>) => Promise<T>

/** Options for one file sent through the blob door. */
export type Sending = {
  name?: string
  signal?: AbortSignal
  /** Each checkpoint lists the parts the door has received. */
  progress?: (part: number, sent: number[]) => void | Promise<void>
  /** Reuse a checkpoint for the same bytes after reopening the queue. */
  hash?: FileHash
  prepared?: (hash: FileHash) => void | Promise<void>
  /** Number of requests sending parts of this file concurrently. */
  lanes?: number
  /** Send it in parts whatever its size; else only from 32 MiB. */
  parts?: boolean
  /** How many times longer than at first a request may go unanswered before
   * it counts as dropped: a caller trying a file again after drops passes
   * more (default 1). */
  patience?: number
  clock?: Clock
}

/** A request the connection stopped answering: it is dropped, as a failed
 * fetch is, and so a `TypeError`. */
export class Stalled extends TypeError {
  constructor() {
    super('The connection stopped answering')
  }
}

// A phone whose connection died mid-request (it changed networks, slept, or
// walked out of range) can hold the request open with no answer, for far
// longer than any person waits. Each request is given its bytes at a slow
// phone's pace (64 KB a second) and 30 seconds more, then dropped; each drop
// doubles what the next is given, so a connection slower than that still
// gets its bytes through.
let FLOOR = 30_000
let PACE = 64

let giveUp = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) return reject(signal.reason)
    signal.addEventListener('abort', () => reject(signal.reason), {
      once: true,
    })
  })

let SPLIT = 32 * MIB

let sendParts = async (
  items: number[],
  lanes: number,
  go: (item: number) => Promise<unknown>,
) => {
  let next = 0
  let failure: { error: unknown } | undefined
  let lane = async () => {
    while (!failure && next < items.length) {
      try {
        await go(items[next++])
      } catch (error) {
        failure ??= { error }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, lane))
  if (failure) throw failure.error
}

let receipt = (value: unknown, size: number): Uploaded => {
  let result = value as Uploaded | null
  if (
    !result || !/^[a-f0-9]{64}$/.test(result.eid) ||
    typeof result.attachment != 'string' || !result.attachment ||
    typeof result.url != 'string' || typeof result.mime != 'string' ||
    result.bytes !== size
  ) {
    throw new Error('The server did not confirm the uploaded file')
  }
  return result
}

/** Send a file whole or through the blob door's resumable multipart protocol.
 * Each multipart attempt asks the door which parts still need to arrive. */
export let uploading = (
  ask: Ask,
  again: Again = (call) => call(),
): (file: Blob, opts?: Sending) => Promise<Uploaded> =>
async (
  file,
  {
    name: named,
    signal,
    progress,
    hash,
    prepared,
    lanes = 4,
    parts = false,
    patience = 1,
    clock = system,
  } = {},
) => {
  let name = named ?? (file as File).name ?? ''
  let mime = file.type || 'application/octet-stream'
  let drops = 0
  let once = async (path: string, init: RequestInit) => {
    signal?.throwIfAborted()
    let held = new AbortController()
    let stop = () => held.abort(signal!.reason)
    signal?.addEventListener('abort', stop, { once: true })
    let bytes = init.body instanceof Blob ? init.body.size : 0
    let cancel = clock.after(
      (FLOOR + bytes / PACE) * patience * 2 ** Math.min(drops, 4),
      () => held.abort(new Stalled()),
    )
    try {
      return await Promise.race([
        ask(path, { ...init, signal: held.signal }),
        giveUp(held.signal),
      ])
    } catch (error) {
      if (held.signal.reason instanceof Stalled && !signal?.aborted) {
        drops++
        throw held.signal.reason
      }
      throw error
    } finally {
      cancel()
      signal?.removeEventListener('abort', stop)
    }
  }
  let send = (path: string, init: RequestInit) => again(() => once(path, init))
  let whole = async () =>
    receipt(
      await send('blob', {
        method: 'POST',
        headers: {
          'content-type': mime,
          ...(name ? { 'x-yak-name': encodeURIComponent(name) } : {}),
        },
        body: file,
      }),
      file.size,
    )
  if (file.size < (parts ? 1 : SPLIT)) return await whole()
  let found = hash ?? await hashed(file, signal)
  if (!hash) await prepared?.(found)
  let { sha, states } = found
  let at = `blob/${sha}`
  let stand = () =>
    send(at, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        bytes: file.size,
        name: encodeURIComponent(name),
        mime,
      }),
    }) as Promise<Uploaded | { part: number; need: number[] }>

  // The bucket may have expired the upload since the last POST, or found it
  // could not be put together (409): it is begun again.
  let status = (error: unknown) => (error as { status?: number })?.status
  let gone = (error: unknown) => status(error) == 409
  for (let round = 0; round < 4; round++) {
    let held
    try {
      held = await stand()
    } catch (error) {
      if (gone(error)) continue
      // A door that takes no uploads in parts takes the file whole.
      if (status(error) == 501) return await whole()
      throw error
    }
    if (!held || typeof held != 'object' || !('need' in held)) {
      return receipt(held, file.size)
    }
    if (
      !Number.isInteger(held.part / MIB) || held.part <= 0 ||
      !Array.isArray(held.need)
    ) {
      throw new Error('The server did not say which parts it needs')
    }
    let { part, need } = held
    let missing = new Set(need)
    let sent = new Set(
      Array.from(
        { length: Math.ceil(file.size / part) },
        (_, i) => i + 1,
      ).filter((n) => !missing.has(n)),
    )
    let checked = () => progress?.(part, [...sent].sort((a, b) => a - b))
    await checked()
    try {
      await sendParts(need, lanes, async (n) => {
        await send(`${at}/${n}`, {
          method: 'PUT',
          headers: { 'x-yak-state': states[(n - 1) * part / MIB] },
          body: file.slice((n - 1) * part, n * part),
        })
        sent.add(n)
        await checked()
      })
    } catch (error) {
      if (!gone(error)) throw error
    }
  }
  throw new Error(`The upload of ${name || 'a file'} did not finish`)
}
