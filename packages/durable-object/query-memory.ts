import { AsyncLocalStorage } from 'node:async_hooks'
import { resolvers } from '@yaks/fp'
import { Refused } from '@yaks/graph/errors'
import type { Row } from '@yaks/sql'

let spending = new AsyncLocalStorage<{
  connection: object
  spend: (bytes: number) => void
  active: boolean
}>()

// Charge the cursor as it yields, before SQLite rows become decoded graph
// bundles and a response. Include room for copies, objects and JSON escaping.
export let queryRows = (
  cursor: Iterable<Row>,
  connection: object,
): Row[] | undefined => {
  let page = spending.getStore()
  if (!page?.active || page.connection !== connection) return
  let rows: Row[] = []
  for (let row of cursor) {
    let bytes = 160
    for (let key in row) {
      let value = row[key]
      bytes += 80 + 2 * key.length +
        (typeof value == 'string'
          ? 6 * value.length
          : value instanceof ArrayBuffer || ArrayBuffer.isView(value)
          ? 4 * value.byteLength
          : 8)
    }
    page.spend(bytes)
    rows.push(row)
  }
  return rows
}

/** Read a member's response under the enclosing Store's query allowance. */
export let queryJson = async (answer: Response): Promise<unknown> => {
  let page = spending.getStore()
  if (!page || !answer.body) return await answer.json()
  let reader = answer.body.getReader()
  let decode = new TextDecoder()
  let text = ''
  try {
    while (true) {
      let { done, value } = await reader.read()
      if (done || !value) return JSON.parse(text + decode.decode())
      page.spend(8 * value.byteLength)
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
  constructor() {
    super(
      'Query page exceeds the Store read budget. Use .limit and .after to page, or .fields to read smaller rows.',
    )
  }
}

type Read = (spend: (bytes: number) => void) => Response | Promise<Response>

type ReadOpts = { signal?: AbortSignal; admission?: 'page' | 'wide' }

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
    let turn = {
      bytes,
      start: () => {
        signal?.removeEventListener('abort', cancel)
        ready.resolve()
      },
    }
    let cancel = () => {
      waiting.splice(waiting.indexOf(turn), 1)
      ready.reject(signal!.reason)
      advance()
    }
    waiting.push(turn)
    signal?.addEventListener('abort', cancel, { once: true })
    advance()
    await ready.promise
    return () => {
      reserved -= bytes
      advance()
    }
  }
}

/** The shared memory allowance for one Store's query pages, including pages
 * still being sent. A read can charge bytes it assembles outside the SQL
 * cursor. `hold` releases a page when its body ends or is cancelled. */
export let queryMemory = (
  connection: () => object,
  hold: (answer: Response, release: () => void) => Response,
  page = 12 * 1024 * 1024,
  store = 24 * 1024 * 1024,
): (read: Read, opts?: ReadOpts) => Promise<Response> => {
  let admit = room(store)
  let used = 0
  return async (
    read: Read,
    { signal, admission }: ReadOpts = {},
  ): Promise<Response> => {
    let at = connection()
    let parent = spending.getStore()
    let nested = parent?.active && parent.connection === at
    let leave = admission && !nested
      ? await admit(admission == 'wide' ? store : Math.min(page, store), signal)
      : undefined
    let bytes = 0
    let reservation = {
      connection: at,
      active: true,
      spend: (size: number) => {
        if (!reservation.active || bytes + size > page || used + size > store) {
          throw new QueryPage()
        }
        used += size
        bytes += size
      },
    }
    let release = () => {
      if (!reservation.active) return
      reservation.active = false
      used -= bytes
      bytes = 0
      leave?.()
    }
    try {
      signal?.throwIfAborted()
      let answer = await spending.run(
        reservation,
        () => read(reservation.spend),
      )
      return answer.ok && bytes ? hold(answer, release) : (release(), answer)
    } catch (error) {
      release()
      throw error
    }
  }
}
