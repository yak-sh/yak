import { AsyncLocalStorage } from 'node:async_hooks'
import { resolvers } from '@yaks/fp'
import { Refused } from '@yaks/graph/errors'
import type { Row } from '@yaks/sql'

type Spend = (bytes: number, limit?: number) => void

let spending = new AsyncLocalStorage<{
  connection: object
  spend: Spend
  active: boolean
}>()

/** What a row is charged, in estimated bytes: its object and a slot per
 * column; a string up to two bytes a character (V8 keeps one wider than
 * Latin-1 so), which leaves room for its decoded copy and the reply's JSON
 * beside it. The column names are the statement's own, interned once, not
 * copied per row. Charged at 6 bytes a character and 80 a column, one
 * 10,000-row listing of jeff/youtube-archive came to 34 MB for 2.9 MB of
 * heap: past the 12 MiB page, so it was read once for nothing and again in
 * five windows. */
export let weigh = (row: Row): number => {
  let bytes = 64
  for (let key in row) {
    let value = row[key]
    bytes += 16 +
      (typeof value == 'string'
        ? 2 * value.length
        : value instanceof ArrayBuffer || ArrayBuffer.isView(value)
        ? 2 * value.byteLength
        : 0)
  }
  return bytes
}

// Charge the cursor as it yields, before SQLite rows become decoded graph
// bundles and a response.
export let queryRows = (
  cursor: Iterable<Row>,
  connection: object,
): Row[] | undefined => {
  let page = spending.getStore()
  if (!page?.active || page.connection !== connection) return
  let rows: Row[] = []
  for (let row of cursor) {
    page.spend(weigh(row), rows.length)
    rows.push(row)
  }
  return rows
}

/** Read a member's response under the enclosing Store's query allowance. */
export let queryJson = async (answer: Response): Promise<unknown> => {
  let page = spending.getStore()
  if (!page?.active || !answer.body) return await answer.json()
  let reader = answer.body.getReader()
  let decode = new TextDecoder()
  let text = ''
  try {
    while (true) {
      let { done, value } = await reader.read()
      if (done || !value) return JSON.parse(text + decode.decode())
      // Async work can inherit a read's context and outlive its allowance,
      // including while this reader is waiting for the next chunk.
      if (page.active) page.spend(8 * value.byteLength)
      text += decode.decode(value, { stream: true })
    }
  } catch (error) {
    await reader.cancel()
    throw error
  } finally {
    reader.releaseLock()
  }
}

export class QueryPage extends Refused {
  constructor(
    readonly budgetBytes: number,
    readonly attemptedBytes: number,
    readonly limit?: number,
    shared = false,
  ) {
    let mib = 1024 * 1024
    let budget = budgetBytes % mib == 0
      ? `${budgetBytes / mib} MiB (${
        budgetBytes.toLocaleString('en-US')
      } bytes)`
      : `${budgetBytes.toLocaleString('en-US')} bytes`
    let charged = attemptedBytes.toLocaleString('en-US')
    let narrow = 'Use .fields=component.property to read fewer fields.'
    let page = limit === 0
      ? ''
      : ` Try .limit=${
        limit ?? 1
      } and use .after=<last entity.eid> to continue.`
    super(
      'Query page exceeds the Store read budget. ' +
        `The ${shared ? 'shared' : 'per-request'} budget is ${budget}. ` +
        `The ${
          shared ? 'active reads reached' : 'request reached'
        } ${charged} estimated bytes before the read stopped.` +
        `${page} ${narrow}`,
    )
  }
}

type Read<T> = (spend: Spend) => T | Promise<T>

// What a read waits for room for before it runs: a full page, the whole
// allowance (`wide`), or the bytes it already knows it will hold.
type ReadOpts = { signal?: AbortSignal; admission?: 'page' | 'wide' | number }

type QueryMemory = {
  (read: Read<Response>, opts?: ReadOpts): Promise<Response>
  value<T>(read: Read<T>, opts: ReadOpts): Promise<T>
}

// Give an admitted read room for a full page. A wide reply also needs room
// for the smaller page it is reading, so it takes the whole allowance.
let room = (store: number) => {
  let reserved = 0
  let waiting: { bytes: number; start: () => void }[] = []
  let advance = () => {
    while (waiting.length && reserved + waiting[0].bytes <= store) {
      let next = waiting.shift()!
      reserved += next.bytes
      next.start()
    }
  }
  return async (bytes: number, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    let ready = resolvers<void>()
    let granted = false
    let turn = {
      bytes,
      start: () => {
        granted = true
        ready.resolve()
      },
    }
    let release = () => {
      signal?.removeEventListener('abort', cancel)
      if (!granted) return
      granted = false
      reserved -= bytes
      advance()
    }
    let cancel = () => {
      // The request may lose its continuation between the grant and await.
      if (granted) return release()
      waiting.splice(waiting.indexOf(turn), 1)
      ready.reject(signal!.reason)
      advance()
    }
    waiting.push(turn)
    signal?.addEventListener('abort', cancel, { once: true })
    advance()
    await ready.promise
    return release
  }
}

type Sizes = {
  /** The most one read may hold. */
  page?: number
  /** The most every read in flight holds together. */
  store?: number
  /** The wait for room, as its owner names and times its waits. */
  admitting?: (wait: () => Promise<() => void>) => Promise<() => void>
}

/** The shared memory allowance for one Store's query pages, including pages
 * still being sent. A read can charge bytes it assembles outside the SQL
 * cursor. `hold` releases a page when its body ends or is cancelled. */
export let queryMemory = (
  connection: () => object,
  hold: (answer: Response, release: () => void) => Response,
  {
    page = 12 * 1024 * 1024,
    store = 24 * 1024 * 1024,
    admitting = (wait) => wait(),
  }: Sizes = {},
): QueryMemory => {
  let admit = room(store)
  let used = 0
  let run = async <T>(
    read: Read<T>,
    { signal, admission }: ReadOpts = {},
    keep?: (answer: T, release: () => void) => T,
  ): Promise<T> => {
    let at = connection()
    let parent = spending.getStore()
    let nested = parent?.active && parent.connection === at
    let leave = admission != null && !nested
      ? await admitting(() =>
        admit(
          admission == 'wide'
            ? store
            : Math.min(admission == 'page' ? page : admission, store),
          signal,
        )
      )
      : undefined
    // A wide read holds the whole allowance, so it may assemble up to it.
    let most = admission == 'wide' && !nested ? store : page
    let bytes = 0
    let reservation = {
      connection: at,
      active: true,
      spend: (size: number, limit?: number) => {
        signal?.throwIfAborted()
        if (!reservation.active || bytes + size > most) {
          throw new QueryPage(most, bytes + size, limit)
        }
        if (used + size > store) {
          throw new QueryPage(store, used + size, undefined, true)
        }
        used += size
        bytes += size
      },
    }
    let release = () => {
      if (!reservation.active) return
      reservation.active = false
      signal?.removeEventListener('abort', release)
      used -= bytes
      bytes = 0
      leave?.()
    }
    // A disconnected fetch can lose its continuation or response stream
    // without calling the body's cancel hook. The request owns the allowance.
    signal?.addEventListener('abort', release, { once: true })
    try {
      signal?.throwIfAborted()
      let answer = await spending.run(
        reservation,
        () => read(reservation.spend),
      )
      signal?.throwIfAborted()
      return keep && bytes ? keep(answer, release) : (release(), answer)
    } catch (error) {
      release()
      throw error
    }
  }
  let response = (read: Read<Response>, opts?: ReadOpts) =>
    run(
      read,
      opts,
      (answer, release) =>
        answer.ok ? hold(answer, release) : (release(), answer),
    )
  return Object.assign(response, {
    value: <T>(read: Read<T>, opts: ReadOpts) => run(read, opts),
  })
}
