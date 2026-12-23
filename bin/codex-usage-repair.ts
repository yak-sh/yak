// T-8237. Replace managed Codex stdout totals with rollout request rows.
// Run on a copy first: deno run -A bin/codex-usage-repair.ts <copy config>
// --session <eid or S-number> narrows to one run. --all includes first turns
// of sessions that never resumed, whose totals are not overcounts.
import { compose } from '@yaks/cli/host'
import { type Bundle, type Comp, type Graph, token } from '@yaks/graph'
import { joined, line } from '@yaks/query'
import { read } from '../packages/cli/config.ts'
import { archive } from '../packages/session/archive.ts'
import { codexRequests } from '../packages/session/codex-usage.ts'
import { type Found, held, homes } from '../packages/session/files.ts'
import { records } from '../packages/session/log.ts'
import { recompute } from '../packages/spend/day.ts'
import { dayEid, dayOf } from '../packages/spend/window.ts'

let comp = (b: Bundle, name: string): Comp => (b[name] as Comp) ?? {}

async function* lines(path: string) {
  if (!path.endsWith('.zst')) return yield* records(path)
  let stream = archive(path)
  try {
    yield* records(path, stream)
  } finally {
    await stream.close()
  }
}

type Turn = { id: string; at: string; total: Comp }

// Match the exact stdout counters, not the graph's import clock: some stops
// reached the graph minutes later. Rollout token_count totals mirror stdout;
// unlike the per-response records, they can omit compaction requests.
let completions = async (path: string): Promise<Turn[]> => {
  let done: Turn[] = []
  let total: Comp = {}, active: unknown, counted = false
  for await (let raw of lines(path)) {
    if (!/"(?:task_started|task_complete|token_count)"/.test(raw)) continue
    let { timestamp, type, payload } = JSON.parse(raw)
    if (type != 'event_msg') continue
    if (payload.type == 'task_started') {
      active = payload.turn_id
      counted = false
    }
    if (payload.type == 'token_count' && payload.info?.total_token_usage) {
      let next = payload.info.total_token_usage as Comp
      if (
        next.input_tokens != total.input_tokens ||
        next.output_tokens != total.output_tokens
      ) counted = true
      total = next
    }
    if (
      payload.type == 'task_complete' && counted &&
      typeof active == 'string' && active == payload.turn_id &&
      typeof timestamp == 'string'
    ) {
      done.push({ id: active, at: timestamp, total })
      active = undefined
    }
  }
  return done
}

let fields = {
  input_tokens: 'input_tokens',
  cached_tokens: 'cached_input_tokens',
  output_tokens: 'output_tokens',
  cache_write_tokens: 'cache_write_input_tokens',
  reasoning_tokens: 'reasoning_output_tokens',
  total_tokens: 'total_tokens',
}
let agrees = (old: Bundle, t: Turn): boolean => {
  let usage = comp(old, 'usage')
  let lag = Date.parse(String(comp(old, 'created').at)) - Date.parse(t.at)
  return lag >= -2000 && lag <= 30 * 60_000 && usage.input_tokens != null &&
    Object.entries(fields).every(([stored, raw]) =>
      usage[stored] == null || usage[stored] === t.total[raw]
    )
}

let retire = (old: Bundle): Bundle => ({
  entity: { eid: old.entity.eid },
  usage: null,
  ...old.cost ? { cost: null } : {},
  ...old.context_parts ? { context_parts: null } : {},
  $was: Object.fromEntries(
    ['usage', 'cost', 'context_parts', 'ask'].map((name) => [
      name,
      { '': token(old[name]) },
    ]),
  ),
})

let report = (data: object) => console.log(JSON.stringify(data))

let repair = async (
  g: Graph,
  s: Bundle,
  rollout?: Found,
): Promise<string[]> => {
  let session = s.entity.eid
  let transcript = comp(s, 'session').transcript
  if (typeof transcript != 'string') return []
  let old = await g.read(
    line`.stop .usage .entry.session=${session} .lines.file=${transcript} ?cost ?context_parts ?ask ?created`,
  )
  if (!old.length) return []
  if (!rollout) {
    report({ session, missingRollout: old.length })
    return []
  }
  let pending = new Map<string, Bundle[]>()
  let turns = await completions(rollout.path)
  for (let b of old) {
    let matches = turns.filter((t) => agrees(b, t))
    if (matches.length != 1) continue
    let id = matches[0].id
    pending.set(id, [...pending.get(id) ?? [], b])
  }
  let asks = new Map(
    [...pending].filter(([, rows]) => rows.length == 1).map(([id, [b]]) => [
      id,
      comp(b, 'ask'),
    ]),
  )
  let found = new Map<string, Set<string>>()
  let requests = asks.size
    ? await codexRequests(g, session, rollout.path, {
      ask: ({ at, turn }) => {
        if (!turn || !asks.has(turn)) return
        let days = found.get(turn) ?? new Set<string>()
        days.add(dayOf(at))
        found.set(turn, days)
        return asks.get(turn)
      },
    })
    : 0
  let retired = requests
    ? [...found.keys()].map((id) => pending.get(id)![0])
    : []
  let days = new Set([...found.values()].flatMap((set) => [...set]))
  let oldDays = new Set(
    retired.map((b) => dayOf(String(comp(b, 'created').at))),
  )
  for (let day of oldDays) days.add(day)
  if (retired.length) {
    // New asks mark their own days; a retired stop might have been imported
    // on another day. Mark that day in the same transaction as the removal.
    await g.apply([
      ...retired.map(retire),
      ...[...oldDays].map((day) => ({
        entity: { eid: dayEid(day) },
        untallied: { day },
      })),
    ], { trusted: true, stamp: false })
  }
  report({
    session,
    retired: retired.length,
    requests,
    unmatched: old.length - retired.length,
    oldInput: retired.reduce(
      (n, b) => n + Number(comp(b, 'usage').input_tokens),
      0,
    ),
  })
  return [...days]
}

let [config, ...flags] = Deno.args
if (!config) throw new Error('explicit config required')
let at = flags.indexOf('--session')
let only = at < 0 ? undefined : flags[at + 1]
if (at >= 0 && !only) throw new Error('--session needs an eid or S-number')
let all = flags.includes('--all')
let host = await compose(read(config), ['graph'])
try {
  let { graph: g } = host
  let found = await held((await homes()).filter((h) => h.runner == 'codex'))
  let rollouts = new Map(found.map((f) => [f.id, f]))
  let cohort = line`.session .exit .process.command~=${
    all ? 'codex exec' : 'codex exec resume'
  } .fields=session.id,session.transcript,process.command`
  let sessions = await g.read(
    only ? joined([cohort, line`.entity.eid=${only}`], '&') : cohort,
  )
  let command = all ? /^codex exec(?:\s|$)/ : /^codex exec resume(?:\s|$)/
  report({ sessions: sessions.length })
  let days = new Set<string>()
  for (let s of sessions) {
    if (!command.test(String(comp(s, 'process').command))) continue
    for (
      let day of await repair(g, s, rollouts.get(String(comp(s, 'session').id)))
    ) {
      days.add(day)
    }
  }
  for (let day of [...days].sort()) {
    await recompute(g, day)
    report({ retallied: day })
  }
} finally {
  await host.close()
}
