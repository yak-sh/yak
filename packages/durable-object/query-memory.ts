import { AsyncLocalStorage } from 'node:async_hooks'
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

/** The shared memory allowance for one Store's query pages, including pages
 * still being sent. A read can charge bytes it assembles outside the SQL
 * cursor. `hold` releases a page when its body ends or is cancelled. */
export let queryMemory = (
  connection: () => object,
  hold: (answer: Response, release: () => void) => Response,
  page = 12 * 1024 * 1024,
  store = 24 * 1024 * 1024,
): (read: Read) => Promise<Response> => {
  let used = 0
  return async (
    read: Read,
  ): Promise<Response> => {
    let bytes = 0
    let reservation = {
      connection: connection(),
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
      reservation.active = false
      used -= bytes
      bytes = 0
    }
    try {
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
