/** What a person's writes cost through the yaks.app kernel in memory
 * (workers/yak/probe.ts `fresh`): each lap a new person signs in, makes an app,
 * writes a one-word vocab, deploys it, writes one row and reads it back, each
 * call through the MCP door as a connector sends it.
 *
 *   deno task bench kernel-writes
 *   deno run -A bench/kernel-writes.ts --direct [laps]
 *
 * The first measures it as a suite (./standalone.ts); the second prints each
 * call's medians: wall and CPU milliseconds, statements, and time in SQLite.
 *
 * Each operation's sample is the call alone, until its answer; the work it
 * left owed after answering is settled before the next call starts, outside
 * the timing. `counts.statements` is the SQLite statements the call ran,
 * `counts.owed` those of the work settled after it. Two laps warm the kernel
 * first and are not kept. `PROFILE=<operation>` writes a CPU profile of each
 * kept call of that operation to `<operation>-<n>.cpuprofile`; `SQLTOP=<operation>`
 * lists the statements that operation spent the most time in, per call. */
import { Session } from 'node:inspector'
import { sqlStatements } from './sql-counts.ts'
import { type Sample, type Samples, stopwatch } from '@yaks/benchmark'
import { standaloneMain } from './standalone-main.ts'
import { KERNEL_WRITES } from './names.ts'

type Operation = typeof KERNEL_WRITES[number]

const WARM = 2
const PROFILE = Deno.env.get('PROFILE')
const SQLTOP = Deno.env.get('SQLTOP')

export async function measure(
  args: string[] = [],
): Promise<Record<string, Samples>> {
  let laps = Number(args[0] ?? 12)
  if (!Number.isInteger(laps) || laps < 1) throw new Error('laps: 1 or more')
  let statements = sqlStatements()
  let { fresh, signIn, txt, vocabFile } = await import(
    '../workers/yak/probe.ts'
  )
  let k = await fresh()
  let sqlTop = new Map<string, { runs: number; prepared: number; ms: number }>()
  let session = new Session()
  session.connect()
  let inspector = (method: string, params?: object) =>
    new Promise<{ profile?: unknown }>((done, fail) =>
      session.post(
        method,
        params ?? {},
        (e, out) => e ? fail(e) : done(out ?? {}),
      )
    )
  if (PROFILE) {
    await inspector('Profiler.enable')
    await inspector('Profiler.setSamplingInterval', { interval: 100 })
  }
  let samples = Object.fromEntries(
    KERNEL_WRITES.map((op) => [op, [] as Sample[]]),
  ) as Record<Operation, Sample[]>
  // The JSON-RPC a connector sends, and nothing a test client checks besides.
  let mcp = (cookie: string) => {
    let id = 0, session = ''
    return async (name: string, args: Record<string, unknown>) => {
      let r = await k.at(k.host, '/mcp', {
        method: 'POST',
        headers: {
          cookie,
          'content-type': 'application/json',
          ...session ? { 'mcp-session-id': session } : {},
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: ++id,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      })
      session = r.headers.get('mcp-session-id') ?? session
      let reply = await r.json()
      if (reply.error || reply.result?.isError) {
        throw new Error(`${name}: ${JSON.stringify(reply)}`)
      }
      return reply.result
    }
  }
  let timed = async <T>(
    op: Operation,
    keep: boolean,
    call: () => Promise<T>,
  ) => {
    let profiling = keep && op == PROFILE
    if (profiling) await inspector('Profiler.start')
    statements.reset()
    let took = stopwatch()
    let out = await call()
    let sample = took()
    if (profiling) {
      let { profile } = await inspector('Profiler.stop')
      await Deno.writeTextFile(
        `${op}-${samples[op].length}.cpuprofile`,
        JSON.stringify(profile),
      )
    }
    let ran = statements.count(), sql = statements.ms()
    if (keep && op == SQLTOP) {
      for (let { sql, ...spent } of statements.top(Infinity)) {
        let all = sqlTop.get(sql) ?? { runs: 0, prepared: 0, ms: 0 }
        sqlTop.set(sql, {
          runs: all.runs + spent.runs,
          prepared: all.prepared + spent.prepared,
          ms: all.ms + spent.ms,
        })
      }
    }
    statements.reset()
    await k.settled()
    if (keep) {
      samples[op].push({
        ...sample,
        source: 'kernel',
        counts: { statements: ran, owed: statements.count() },
        details: { sqlMs: sql },
      })
    }
    return out
  }
  // A lap's calls after sign-in, each named for the tool it calls.
  let app = 'notes'
  let calls: [Exclude<Operation, 'sign-in'>, Record<string, unknown>][] = [
    ['app_new', { slug: app, title: 'Notes', blank: true }],
    ['app_files', {
      app,
      op: 'write',
      path: 'vocab.json',
      content: vocabFile({ note: { text: txt } }),
    }],
    ['app_deploy', { app, message: 'The note word' }],
    ['graph_apply', {
      app,
      entities: [{ entity: { eid: '$note' }, note: { text: 'One' } }],
    }],
    ['graph_query', { app, query: '.note' }],
  ]
  try {
    for (let lap = 0; lap < WARM + laps; lap++) {
      let keep = lap >= WARM
      let person = await timed('sign-in', keep, () => signIn(k))
      let tool = mcp(person.cookie)
      for (let [name, args] of calls) {
        await timed(name, keep, () => tool(name, args))
      }
    }
  } finally {
    statements.close()
    session.disconnect()
    let top = [...sqlTop].sort((a, b) => b[1].ms - a[1].ms).slice(0, 25)
    for (let [sql, { runs, prepared, ms }] of top) {
      console.error(
        `${(ms / laps).toFixed(2)} ms ${runs / laps} runs ` +
          `${prepared / laps} prepared  ${
            sql.replace(/\s+/g, ' ').slice(0, 300)
          }`,
      )
    }
    await k.stop()
  }
  return samples
}

if (import.meta.main) {
  if (Deno.args.includes('--direct')) {
    let laps = Deno.args.find((a) => /^\d+$/.test(a))
    let out = await measure(laps ? [laps] : [])
    for (let [op, list] of Object.entries(out) as [string, Sample[]][]) {
      let median = (xs: number[]) =>
        xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)]
      console.log(
        op.padEnd(12),
        `${median(list.map((s) => s.value)).toFixed(1)} ms`.padStart(10),
        `cpu ${median(list.map((s) => s.cpu ?? 0)).toFixed(1)} ms`.padStart(14),
        `${median(list.map((s) => s.counts!.statements))} statements`
          .padStart(16),
        `+${median(list.map((s) => s.counts!.owed))} owed`,
        `${
          median(list.map((s) => (s.details as { sqlMs: number }).sqlMs))
            .toFixed(1)
        } ms in SQLite`,
      )
    }
    Deno.exit(0)
  } else await standaloneMain('kernel-writes')
}
