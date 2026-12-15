/** What an Operator turn costs in a space's Builder, in memory: a person's
 * line posted to /operator/receive, the wake that runs it, and the work it
 * leaves, settled. A first turn is a new space's, on a store that has never
 * been written; a warm turn is a later one in a space that has had several.
 *
 *   deno run -A --node-modules-dir=manual --preload bin/test-runtime.ts \
 *     bench/operator-turns.ts [spaces] [turns]
 *
 * Prints each kind's medians: wall and CPU milliseconds and SQLite statements.
 * The first space warms the process and is not kept. `SQLTOP=first|warm`
 * lists the statements that kind ran most, per turn; `REPEATS=1` the reads a
 * warm turn asked again with no write between, and where from. */
import { sqlStatements } from './sql-counts.ts'
import { stopwatch } from '@yaks/benchmark'
import { Database } from '@yaks/sqlite/testing'

type Kind = 'first' | 'warm'
const SQLTOP = Deno.env.get('SQLTOP') as Kind | undefined

let statements = sqlStatements()
let repeated = new Map<string, { n: number; at: Map<string, number> }>()
let counting = false
if (Deno.env.get('REPEATS')) {
  let prepare = Database.prototype.prepare
  let seen = new Set<string>()
  // Where a statement was asked from, past the drivers.
  let caller = () => {
    Error.stackTraceLimit = 60
    return new Error().stack!.split('\n').slice(3)
      .filter((l) =>
        !/durable-object|sql-counts|ext:|node:|native.ts|driver.ts|revision.ts|ledger.ts|sqlite\/read.ts|unit.ts|operator-turns/
          .test(l)
      )
      .slice(0, 9).map((l) => l.trim().replace(/.*\/(packages|workers)\//, ''))
      .join(' < ')
  }
  Database.prototype.prepare = function (
    this: InstanceType<typeof Database>,
    ...args: Parameters<typeof prepare>
  ) {
    let statement = prepare.apply(this, args)
    let sql = String(args[0])
    let read = /^\s*(select|with)\b/i.test(sql)
    let scope = /^\s*(savepoint|release)\b/i.test(sql)
    for (let key of ['all', 'value', 'values', 'get', 'run'] as const) {
      let run = statement[key]
      Reflect.set(statement, key, (...params: unknown[]) => {
        let asked = sql + JSON.stringify(params)
        if (!read && !scope) seen.clear()
        else if (read && counting && seen.has(asked)) {
          let r = repeated.get(sql) ?? { n: 0, at: new Map() }
          let at = caller()
          r.n++
          r.at.set(at, (r.at.get(at) ?? 0) + 1)
          repeated.set(sql, r)
        }
        if (read) seen.add(asked)
        return Reflect.apply(run, statement, params)
      })
    }
    return statement
  } as typeof prepare
}

let { Builder } = await import('../workers/yak/build.ts')
let { ai, modelPage, preparedPlatform, state } = await import(
  '../workers/yak/testing.ts'
)
let { directory, fetch: dirFetch } = await import(
  '../workers/yak/directory.ts'
)
let { WAKE } = await import('@yaks/platform/door')

let spaces = Number(Deno.args[0] ?? 6), turns = Number(Deno.args[1] ?? 4)
let ADA = 'a0000000-0000-4000-8000-0000000000ad'
let OWNER = { 'x-yak-person': ADA, 'x-yak-role': 'owner' }
let { env } = preparedPlatform('a bench secret', {
  AI: ai(Array.from({ length: 10_000 }, () => ({ text: 'Done.' }))),
  MODEL_FETCH: () => Promise.resolve(modelPage(0.15, 0.5)),
})
let dir = directory({ fetch: (r: Request) => dirFetch(r, env) })
await dir.apply({ entities: [{ entity: { eid: ADA }, person: {} }] }, OWNER)

// A new space with Ada its owner, and a way to say a line to its Operator.
let space = async (slug: string) => {
  await dir.apply({
    entities: [
      {
        entity: { eid: '$space' },
        doc: { title: slug },
        space: { slug, store: slug },
      },
      {
        entity: { eid: '$seat' },
        member: { space: '$space', person: ADA, role: 'owner' },
      },
    ],
  }, OWNER)
  let { eid } = (await dir.space(slug))!
  let ctx = state()
  let object = new Builder(ctx, env)
  let post = async (path: string, headers: HeadersInit, body: unknown) => {
    let r = await object.fetch(
      new Request(`https://builder${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
    )
    await r.body?.cancel()
  }
  return async (say: string) => {
    await post(
      '/operator/receive',
      { 'x-space-eid': eid, 'x-yak-person': ADA },
      {
        say,
        request: { channel: 'chat' },
      },
    )
    await post(WAKE, { 'x-yak-kernel': '1' }, {})
    while (ctx.pending.size) await Promise.all(ctx.pending)
  }
}

let kept: Record<Kind, { wall: number; cpu: number; n: number }[]> = {
  first: [],
  warm: [],
}
let top = new Map<string, { runs: number; ms: number }>()
let timed = async (kind: Kind, keep: boolean, act: () => Promise<void>) => {
  statements.reset()
  counting = keep && kind == 'warm'
  let took = stopwatch()
  await act()
  let { value, cpu } = took()
  counting = false
  if (!keep) return
  kept[kind].push({ wall: value, cpu, n: statements.count() })
  if (SQLTOP != kind) return
  for (let { sql, runs, ms } of statements.top(Infinity)) {
    let all = top.get(sql) ?? { runs: 0, ms: 0 }
    top.set(sql, { runs: all.runs + runs, ms: all.ms + ms })
  }
}

for (let s = 0; s <= spaces; s++) {
  let turn = await space(`bench${s}`)
  await timed('first', s > 0, () => turn('hello'))
  for (let t = 1; t <= turns; t++) {
    await timed('warm', s > 0 && t > 2, () => turn(`line ${t}`))
  }
}
statements.close()

let line = (sql: string, n: number) => sql.replace(/\s+/g, ' ').slice(0, n)
let per = (n: number, kind: Kind) => (n / kept[kind].length).toFixed(1)
for (let [sql, { n, at }] of [...repeated].sort((a, b) => b[1].n - a[1].n)) {
  console.log(`${per(n, 'warm')}x repeated  ${line(sql, 160)}`)
  for (let [where, m] of [...at].sort((a, b) => b[1] - a[1]).slice(0, 4)) {
    console.log(`    ${m} ${where}`)
  }
}
if (SQLTOP) {
  for (
    let [sql, { runs, ms }] of [...top].sort((a, b) => b[1].runs - a[1].runs)
  ) {
    console.log(
      `${per(runs, SQLTOP)}x ${per(ms, SQLTOP)} ms  ${line(sql, 220)}`,
    )
  }
}
let median = (xs: number[]) =>
  xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)]
for (let [kind, list] of Object.entries(kept)) {
  if (!list.length) continue
  console.log(
    `${kind} turn`.padEnd(11),
    `${median(list.map((s) => s.wall)).toFixed(1)} ms`.padStart(9),
    `cpu ${median(list.map((s) => s.cpu)).toFixed(1)} ms`.padStart(14),
    `${median(list.map((s) => s.n))} statements`.padStart(16),
    `(${list.length} turns)`,
  )
}
Deno.exit(0)
