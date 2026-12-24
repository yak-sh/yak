// A D1 database reached over Cloudflare's REST API, for a program that has no
// Worker binding to it: the same three calls a binding answers (@yaks/d1
// `D1Like`), each one request.
// https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/

import type { D1Like, D1Result, D1Value, Row } from '@yaks/d1'
import { accountUrl, answered, resent } from './api.ts'

/** The database, and a token allowed to write to it. */
export type D1Address = {
  /** the account's id */
  account: string
  /** the database's id */
  database: string
  token: string
  fetch?: typeof fetch
}

/** A statement and what it is bound to, waiting to be sent. */
export type D1Query = {
  sql: string
  params: D1Value[]
  bind: (...values: D1Value[]) => D1Query
  all: <T = Row>() => Promise<D1Result<T>>
}

// The API documents parameters as strings; a column's affinity makes a number
// of one again.
let text = (v: D1Value): string | null => {
  if (v instanceof ArrayBuffer) throw new TypeError('bytes cannot be sent here')
  return v == null ? null : String(typeof v == 'boolean' ? Number(v) : v)
}

/** A database's binding, over HTTP. Cloudflare does not say that a batch sent
 * this way is one transaction, so a caller sends only what is safe to send
 * again. */
export let d1Over = (
  { account, database, token, fetch: go }: D1Address,
): D1Like<D1Query> => {
  let send = async (body: unknown) =>
    await answered(
      await resent(
        accountUrl({ CF_ACCOUNT: account }, `/d1/database/${database}/query`),
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        },
        go ? { fetch: go } : {},
      ),
    ) as { results?: Row[] }[]
  let said = ({ sql, params }: D1Query) => ({ sql, params: params.map(text) })
  let rows = (r?: { results?: Row[] }) => ({ results: r?.results ?? [] })
  let query = (sql: string, params: D1Value[]): D1Query => {
    let q: D1Query = {
      sql,
      params,
      bind: (...values) => query(sql, values),
      all: async <T = Row>() => rows((await send(said(q)))[0]) as D1Result<T>,
    }
    return q
  }
  return {
    prepare: (sql) => query(sql, []),
    batch: async (all) =>
      all.length ? (await send({ batch: all.map(said) })).map(rows) : [],
  }
}
