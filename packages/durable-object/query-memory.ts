import { AsyncLocalStorage } from 'node:async_hooks'
import { Refused } from '@yaks/graph/errors'
import type { Row } from '@yaks/sql'

let spending = new AsyncLocalStorage<(bytes: number) => void>()

// Charge the cursor as it yields, before SQLite rows become decoded graph
// bundles and a response. Include room for copies, objects and JSON escaping.
export let queryRows = (cursor: Iterable<Row>): Row[] | undefined => {
  let spend = spending.getStore()
  if (!spend) return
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
    spend(bytes)
    rows.push(row)
  }
  return rows
}

export class QueryPage extends Refused {
  constructor() {
    super(
      'Query page exceeds the Store read budget. Use .limit and .after to page, or .fields to read smaller rows.',
    )
  }
}

/** The shared memory allowance for one Store's query pages, including pages
 * still being sent. `hold` releases a page when its body ends or is cancelled. */
export let queryMemory = (
  hold: (answer: Response, release: () => void) => Response,
  page = 12 * 1024 * 1024,
  store = 24 * 1024 * 1024,
) => {
  let used = 0
  return async (read: () => Promise<Response>): Promise<Response> => {
    let bytes = 0
    let release = () => {
      used -= bytes
      bytes = 0
    }
    try {
      let answer = await spending.run((size) => {
        if (bytes + size > page || used + size > store) throw new QueryPage()
        used += size
        bytes += size
      }, read)
      return answer.ok && bytes ? hold(answer, release) : (release(), answer)
    } catch (error) {
      release()
      throw error
    }
  }
}
