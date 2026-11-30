import { AsyncLocalStorage } from 'node:async_hooks'
import { Refused } from '@yaks/graph/errors'
import type { Row } from '@yaks/sql'

let spending = new AsyncLocalStorage<{
  connection: object
  spend: (bytes: number) => void
  active: boolean
  owner: object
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
  if (!page?.active || !answer.body) return await answer.json()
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

export class SqlMemory extends Refused {}

class QueryPage extends SqlMemory {
  constructor() {
    super(
      'Query page exceeds the Store read budget. Use .limit and .after to page, or .fields to read smaller rows.',
    )
  }
}

/** The shared memory allowance for one Store's query pages, including pages
 * still being sent. `hold` releases a page when its body ends or is cancelled. */
export let queryMemory = (
  connection: () => object,
  hold: (answer: Response, release: () => void) => Response,
  page = 12 * 1024 * 1024,
  store = 24 * 1024 * 1024,
  exhausted: () => SqlMemory = () => new QueryPage(),
): (
  read: (spend: (bytes: number) => void) => Response | Promise<Response>,
) => Promise<Response> => {
  let used = 0
  let owner = {}
  return async (
    read: (spend: (bytes: number) => void) => Response | Promise<Response>,
  ): Promise<Response> => {
    let current = spending.getStore()
    if (current?.active && current.owner === owner) {
      return await read(current.spend)
    }
    let bytes = 0
    let reservation = {
      connection: connection(),
      owner,
      active: true,
      spend: (size: number) => {
        if (!reservation.active || bytes + size > page || used + size > store) {
          throw exhausted()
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
