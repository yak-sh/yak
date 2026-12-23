// The Analytics Engine in memory (not part of the published package).

type Point = { indexes?: string[]; blobs?: string[]; doubles?: number[] }

/**
 * The Analytics Engine dataset, as a list. Cloudflare's own binding
 * takes a point and says nothing back, so what a test can assert on is what
 * was written.
 */
export let dataset = () => {
  let points: Point[] = []
  return {
    points,
    writeDataPoint: (p: Point) => void points.push(p),
  }
}

/**
 * The Analytics Engine SQL API, scripted. There is no binding to
 * swap — reading a dataset is an HTTP call with a token — so this stands in
 * for `globalThis.fetch` and answers only that endpoint, passing everything
 * else through. `rows` is handed the SQL and says what came back, so a test
 * states rows rather than JSON.
 */
export let analytics = (rows: (sql: string) => Record<string, unknown>[]) => {
  let asked: string[] = []
  let real = globalThis.fetch
  globalThis.fetch = ((to: string | Request, init?: RequestInit) => {
    let at = typeof to == 'string' ? to : to.url
    if (!at.includes('/analytics_engine/sql')) return real(to as Request, init)
    let sql = String(init?.body ?? '')
    asked.push(sql)
    return Promise.resolve(Response.json({ data: rows(sql) }))
  }) as typeof fetch
  return { asked, done: () => void (globalThis.fetch = real) }
}
