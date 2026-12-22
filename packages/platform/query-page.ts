import type { Handler } from '@yaks/api'
import { type queryMemory, QueryPage } from '@yaks/durable-object'
import type { Bundle, Taken } from '@yaks/graph'
import {
  after,
  type And,
  bundles,
  type Clause,
  limit,
  map,
  parse,
  stringify,
  windowOf,
} from '@yaks/query/core'
import { stringify as wire } from '@yaks/vocab/wire'
import { overBudget } from './directory-pages.ts'

type Reserve = (
  read: (spend: Spend) => Promise<Response>,
) => Promise<Response>
type Spend = (bytes: number, limit?: number) => void
type Row = { entity: { eid: string } }

let canPage = (clause: Clause): boolean =>
  clause.kind != 'text' && clause.kind != 'near' && clause.kind != 'count' &&
  clause.kind != 'distinct' && clause.kind != 'tally' &&
  clause.kind != 'limit' && clause.kind != 'after' &&
  (clause.kind != 'order' || clause.value.includes('.')) &&
  (clause.kind != 'fields' ||
    clause.fields.every(({ path }) => path.length < 3))

// A query without `.limit` asks for every match: its window is unbounded, and
// it is read in pages until one comes back short.
let windowed = (query: And) => {
  let window = windowOf(query)
  let clauses = query.clauses.filter((c) =>
    c.kind != 'after' && c.kind != 'limit'
  )
  let n = window.limit ?? Infinity
  if (
    !(n == Infinity || Number.isSafeInteger(n)) || n < 2 ||
    query.clauses.length - clauses.length !=
      +(window.limit != null) + +(window.after != null)
  ) return
  let pageable = true
  map({ ...query, clauses }, (clause) => {
    pageable &&= canPage(clause)
    return clause
  })
  if (pageable) return { query: { ...query, clauses }, n, cursor: window.after }
}

type Window = NonNullable<ReturnType<typeof windowed>>

// The first window of an unbounded read whose refusal named no smaller limit.
let OPENING = 256

let smaller = (n: number, fit?: number) =>
  Math.max(1, Math.min(Math.floor(n / 2), fit || Infinity))

let pages = async <R extends Row>(
  { query, n: left, cursor }: Window,
  read: (q: And, size: number) => Promise<R[] | number>,
  append: (rows: R[], fit: number) => void,
  first: unknown,
  estimatedLimit?: number,
): Promise<void> => {
  let size = smaller(left == Infinity ? 2 * OPENING : left, estimatedLimit)
  let fit = 0
  while (left > 0) {
    let n = Math.min(size, left)
    let rows = await read({
      ...query,
      clauses: [
        ...query.clauses,
        limit(n),
        ...cursor == null ? [] : [after(cursor)],
      ],
    }, n)
    if (typeof rows == 'number') {
      size = smaller(n, rows)
      continue
    }
    if (!Array.isArray(rows) || rows.length > n) throw first
    if (!rows.length) return
    fit ||= n
    append(rows, fit)
    left -= rows.length
    if (rows.length < n || left == 0) return
    let next = rows.at(-1)?.entity?.eid
    if (!next || next == cursor) throw first
    cursor = next
  }
}

// A write can move a cursor between reads. Retry the whole window once.
let stable = async <T>(
  read: () => Promise<T>,
  revision: () => number,
  first: T,
  discard?: (answer: T) => void | Promise<void>,
): Promise<T> => {
  for (let attempt = 0; attempt < 2; attempt++) {
    let at = revision()
    let answer = await read()
    if (at == revision()) return answer
    await discard?.(answer)
  }
  return first
}

let budgetRefusal = async (answer: Response) => {
  if (answer.status != 400) return
  let body = await answer.clone().json().catch(() => null) as
    | { message?: string; limit?: number }
    | null
  if (body && overBudget(body.message)) return body
}

/** Read a wide app listing in smaller windows when it exceeds the Store
 * allowance. Drain each page in turn and reserve the assembled reply until
 * its caller has read it. */
export let queryPage = async (
  request: Request,
  read: Handler,
  reserve: Reserve,
  revision: () => number,
  storedWindow?: (query: string) => boolean | Promise<boolean>,
): Promise<Response> => {
  let first = await read(request)
  if (first.status != 400) return first
  let url = new URL(request.url)
  if (url.searchParams.get('listing') != '1') return first
  let refused = await budgetRefusal(first)
  if (!refused) return first
  let line = url.searchParams.get('q') ?? ''
  // A batch is refused whole: no one of its bundles' windows is the line's.
  if (bundles(line).length > 1) return first
  let window = windowed(parse(line))
  if (!window) return first
  if (
    url.searchParams.get('live') == '1' && !await storedWindow?.(line)
  ) return first
  try {
    return await stable(
      () =>
        reserve((spend) =>
          listing(request, read, first, window, spend, refused.limit)
        ),
      revision,
      first,
      (answer) => answer.body?.cancel(),
    )
  } catch (error) {
    if (error instanceof Response) return error
    throw error
  }
}

let listing = async (
  request: Request,
  read: Handler,
  first: Response,
  window: Window,
  spend: Spend,
  estimatedLimit?: number,
): Promise<Response> => {
  let url = new URL(request.url)
  let encode = new TextEncoder()
  let parts = [encode.encode('[')]
  await pages(
    window,
    async (q, n) => {
      url.searchParams.set('q', stringify(q))
      let answer = await read(new Request(url, request))
      if (answer.ok) return await answer.json() as Row[]
      let refused = n == 1 ? undefined : await budgetRefusal(answer)
      if (!refused) throw answer
      await answer.body?.cancel()
      return refused.limit ?? 0
    },
    (rows, fit) => {
      let part = encode.encode(
        (parts.length > 1 ? ',' : '') + JSON.stringify(rows).slice(1, -1),
      )
      // The Blob copies the chunks. Allow for the chunks and their copies.
      spend(128 + 2 * part.byteLength, fit)
      parts.push(part)
    },
    first,
    estimatedLimit,
  )
  parts.push(encode.encode(']'))
  return new Response(new Blob(parts, { type: 'application/json' }))
}

/** Budget a subscription's stored rows the same way as an HTTP listing. */
export let subscriptionPages = (
  memory: ReturnType<typeof queryMemory>,
  revision: () => number,
) =>
async (
  query: Taken,
  read: (query: Taken) => Bundle[] | Promise<Bundle[]>,
  signal?: AbortSignal,
): Promise<Bundle[]> => {
  let page = (q: Taken) =>
    memory.value(() => read(q), { signal, admission: 'page' })
  try {
    return await page(query)
  } catch (error) {
    if (!(error instanceof QueryPage)) throw error
    let window = windowed(typeof query == 'string' ? parse(query) : query)
    if (!window) throw error
    let gather = (spend: Spend) => assembled(window, page, spend, error)
    let rows = await stable(
      () => memory.value(gather, { signal, admission: 'wide' }),
      revision,
      undefined,
    )
    if (rows) return rows
    throw error
  }
}

let assembled = async (
  window: Window,
  read: (query: And) => Promise<Bundle[]>,
  spend: Spend,
  first: QueryPage,
): Promise<Bundle[]> => {
  let all: Bundle[] = []
  let encode = new TextEncoder()
  await pages(
    window,
    async (q, n) => {
      try {
        return await read(q)
      } catch (error) {
        if (n == 1 || !(error instanceof QueryPage)) throw error
        return error.limit ?? 0
      }
    },
    (rows, fit) => {
      spend(128 + 2 * encode.encode(wire(rows)).byteLength, fit)
      all.push(...rows)
    },
    first,
    first.limit,
  )
  return all
}

type Flight = {
  answer: Promise<{ bytes: ArrayBuffer; status: number; headers: Headers }>
  owners: number
  abort: AbortController
}

/** Identical reads in flight on one Store share one answer. A read is the
 * same when its `key` is: the caller names the line, the caller's read scope
 * and the data revision in it, so a write between two asks parts them. The
 * answer is read whole once and each asker gets its own copy; the shared read
 * is cancelled only once every asker has let go. Nothing is kept once the
 * read settles: this is no cache. Two page loads of one app asking the same
 * three 10,000-row listings ran each twice, one behind the other, and the
 * reads behind them passed the gateway's deadline (T-4735). */
export let sharedReads = () => {
  let flying = new Map<string, Flight>()
  return async (
    key: string,
    request: Request,
    read: (request: Request) => Promise<Response>,
  ): Promise<Response> => {
    let flight = flying.get(key)
    if (!flight || flight.abort.signal.aborted) {
      let abort = new AbortController()
      let answer = (async () => {
        let got = await read(new Request(request, { signal: abort.signal }))
        return {
          bytes: await got.arrayBuffer(),
          status: got.status,
          headers: new Headers(got.headers),
        }
      })()
      let made: Flight = { answer, owners: 0, abort }
      flight = made
      flying.set(key, made)
      let settle = () => {
        if (flying.get(key) === made) flying.delete(key)
      }
      answer.then(settle, settle)
    }
    let joined = flight
    joined.owners++
    let signal = request.signal
    let leave = () => {
      if (!--joined.owners) joined.abort.abort(signal.reason)
    }
    signal.addEventListener('abort', leave, { once: true })
    try {
      let { bytes, status, headers } = await new Promise<
        Awaited<Flight['answer']>
      >((resolve, reject) => {
        signal.throwIfAborted()
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        })
        joined.answer.then(resolve, reject)
      })
      return new Response(
        status == 101 || status == 204 || status == 304 ? null : bytes.slice(0),
        { status, headers },
      )
    } finally {
      signal.removeEventListener('abort', leave)
    }
  }
}
