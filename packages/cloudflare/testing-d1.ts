// Cloudflare's D1 query endpoint for a test, answered from a database in
// memory.
import type { D1Like, D1Value, Prepared } from '@yaks/d1'

type Asked = { sql: string; params?: D1Value[] }

/** A `fetch` answering the endpoint over `db`; each request's method, address
 * and authorization are added to `seen`. */
export let d1Api = <S extends Prepared<S>>(
  db: D1Like<S>,
  seen: string[] = [],
): typeof fetch =>
async (input, init) => {
  let request = new Request(input, init)
  seen.push(
    `${request.method} ${request.url} ${request.headers.get('authorization')}`,
  )
  let body = await request.json() as Asked & { batch?: Asked[] }
  try {
    let result = await db.batch(
      (body.batch ?? [body]).map((q) =>
        db.prepare(q.sql).bind(...q.params ?? [])
      ),
    )
    return Response.json({ success: true, errors: [], result })
  } catch (e) {
    return Response.json({
      success: false,
      errors: [{ code: 7500, message: String((e as Error).message) }],
      result: null,
    }, { status: 400 })
  }
}
