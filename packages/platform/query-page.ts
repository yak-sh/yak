import type { Handler } from '@yaks/api'
import {
  after,
  type Clause,
  limit,
  map,
  parse,
  stringify,
  windowOf,
} from '@yaks/query/core'
import { overBudget } from './directory-pages.ts'

type Reserve = (
  read: (spend: (bytes: number) => void) => Promise<Response>,
) => Promise<Response>

let canPage = (clause: Clause): boolean =>
  clause.kind != 'text' && clause.kind != 'near' && clause.kind != 'count' &&
  clause.kind != 'distinct' && clause.kind != 'tally' &&
  clause.kind != 'limit' && clause.kind != 'after' &&
  (clause.kind != 'order' || clause.value.includes('.')) &&
  (clause.kind != 'fields' ||
    clause.fields.every(({ path }) => path.length < 3))

let windowed = (line: string) => {
  let query = parse(line)
  let window = windowOf(query)
  let clauses = query.clauses.filter((c) =>
    c.kind != 'after' && c.kind != 'limit'
  )
  let n = window.limit
  if (
    n == null || !Number.isSafeInteger(n) || n < 2 ||
    query.clauses.length - clauses.length != (window.after == null ? 1 : 2)
  ) return
  let pageable = true
  map({ ...query, clauses }, (clause) => {
    pageable &&= canPage(clause)
    return clause
  })
  if (pageable) return { clauses, n, cursor: window.after }
}

let budgetRefusal = async (answer: Response): Promise<boolean> => {
  if (answer.status != 400) return false
  let body = await answer.clone().json().catch(() => null) as
    | { message?: string }
    | null
  return overBudget(body?.message)
}

/** Read a wide app listing in smaller windows when it exceeds the Store
 * allowance. Drain each page in turn and reserve the assembled reply until
 * its caller has read it. */
export let queryPage = async (
  request: Request,
  read: Handler,
  reserve: Reserve,
  revision: () => number,
): Promise<Response> => {
  let first = await read(request)
  if (first.status != 400) return first
  let url = new URL(request.url)
  if (
    url.searchParams.get('listing') != '1' ||
    url.searchParams.get('live') == '1' || !await budgetRefusal(first)
  ) return first
  let window = windowed(url.searchParams.get('q') ?? '')
  if (!window) return first
  let gather = (spend: (bytes: number) => void) =>
    pages(request, read, first, window, spend)
  // A write can move a cursor between reads. Retry the whole window once
  // if the data changed while it was being assembled.
  for (let attempt = 0; attempt < 2; attempt++) {
    let at = revision()
    let answer = await reserve(gather)
    if (!answer.ok || at == revision()) return answer
    await answer.body?.cancel()
  }
  return first
}

let pages = async (
  request: Request,
  read: Handler,
  first: Response,
  window: NonNullable<ReturnType<typeof windowed>>,
  spend: (bytes: number) => void,
): Promise<Response> => {
  let url = new URL(request.url)
  let { clauses, n: left, cursor } = window
  let size = Math.floor(left / 2)
  let encode = new TextEncoder()
  let parts = [encode.encode('[')]
  while (left > 0) {
    let n = Math.min(size, left)
    url.searchParams.set(
      'q',
      stringify({
        kind: 'and',
        clauses: [
          ...clauses,
          limit(n),
          ...cursor == null ? [] : [after(cursor)],
        ],
      }),
    )
    let answer = await read(new Request(url, request))
    if (!answer.ok) {
      if (n == 1 || !await budgetRefusal(answer)) return answer
      await answer.body?.cancel()
      size = Math.floor(n / 2)
      continue
    }
    let rows = await answer.json() as { entity: { eid: string } }[]
    if (!Array.isArray(rows) || rows.length > n) return first
    if (!rows.length) break
    let part = encode.encode(
      (parts.length > 1 ? ',' : '') + JSON.stringify(rows).slice(1, -1),
    )
    // The Blob copies the chunks. Allow for the chunks and their copies.
    spend(128 + 2 * part.byteLength)
    parts.push(part)
    left -= rows.length
    if (rows.length < n || left == 0) break
    let next = rows.at(-1)?.entity?.eid
    if (!next || next == cursor) return first
    cursor = next
  }
  parts.push(encode.encode(']'))
  return new Response(new Blob(parts, { type: 'application/json' }))
}
