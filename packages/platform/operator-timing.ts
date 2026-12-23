import type { SeenTurnPart } from './operator-timing-browser.ts'
import { derivedEid, minted } from '@yaks/graph/identity'
import type { Bundle } from '@yaks/graph'
import { type TurnPart, turnPart } from '@yaks/timing/operator'
import { capture } from '@yaks/tracker/report'

export type Turn = Pick<TurnPart, 'turn' | 'space' | 'session'>
export type Part = Omit<TurnPart, keyof Turn | 'at' | 'commit' | 'budget'> & {
  at: number
  key?: string
}

// Initial budgets from the hosted Operator baseline on Jeff's spaces.
/** The first word is timed in the person's browser, from sending their words
 * to the reply's first words on the page: their network, the platform's
 * work and the model's time to think and speak, which alone took 1.3 to 3 s
 * of the first words past this budget in December 2026 (T-7711). Past it, a
 * first word is a warning, which the digest's chart counts and which opens
 * no bug; the platform's own part before the model is held to
 * {@link CONTEXT}. */
export let FIRST_WORD = 2200
export let TOOL = 2000
/** The platform's own work before a step asks its model: the transcript,
 * the context the host reads beside it and the notes that follow the
 * person's words in. Typically 100 to 300 ms. */
export let CONTEXT = 2000
// A rollback is a release, as a deploy is (tools.ts `released`).
let TOOL_BUDGETS: Readonly<Record<string, number>> = {
  // A release's own work beside its compile: reading what serves, staging
  // the candidate, its commits and the rows that select it. Deploys that
  // compiled nothing ran 6 to 9.3 s here in December 2026 (bug ba8e874b).
  app_deploy: 10_000,
  app_rollback: 6000,
  app_errors: 4000,
  app_files: 4000,
  // Reads the draft as app_files does, and beside it makes a store branch,
  // gives it the draft's words, bills each run and drops the branch.
  app_test: 4000,
  app_preview: 12_000,
  graph_query: 5000,
  sandbox_ship: 120_000,
  sandbox_wait: 120_000,
}

export let budgetOf = ({ phase, name }: Part): number | undefined =>
  phase == 'first word'
    ? FIRST_WORD
    : phase == 'context'
    ? CONTEXT
    : phase == 'tool' || phase == 'fork start'
    ? (name && Object.hasOwn(TOOL_BUDGETS, name) ? TOOL_BUDGETS[name] : TOOL)
    : undefined

// A Server-Timing header's entries: split on the commas between entries,
// not on those inside a quoted desc, which may name a query listing eids.
let entriesOf = (header: string): string[] =>
  header.match(/(?:[^,"]|"[^"]*")+/g)?.map((e) => e.trim()).filter(Boolean) ??
    []

/** A tool run's Server-Timing entries as a turn part keeps them: the
 * stages that took time, without the `tool_` prefix the run's door adds. */
export let stagesOf = (header: string): string | undefined =>
  entriesOf(header).filter((entry) => !/;dur=0(;|$)/.test(entry))
    .map((entry) => entry.replace(/^tool_/, '')).join(', ') || undefined

/** The stage a tool reports for the time it idled because its caller asked
 * it to, such as an app_preview's `wait`s or a result_wait's wait on the run
 * it picks up: part of the call's time, and none of its latency, so its
 * budget does not count it. */
export let WAITED = 'waited'

/** The stage a tool reports for the time the tools it called were running,
 * such as a code_mode script's nested calls: each is a turn part of its own,
 * on its own budget, so the caller's budget does not count them. */
export let CALLED = 'calls'

/** The stage a tool reports for the time a browser spent loading the pages
 * it was asked to drive: a code_mode script's run beside its nested calls,
 * and app_preview's load of the app's page. The page's load is the app's
 * time, not the tool's, so its budget does not count it. */
export let BROWSED = 'browser'

/** The stage a sandbox tool reports for waking its container: starting it,
 * restoring the files it kept and installing its `yak`, or waiting out a
 * snapshot already underway (workers/yak sandbox.ts `workbench`). A cold container is no part of the
 * command's latency, so the tool's budget leaves it out, and the wake is held
 * to a budget of its own, {@link WAKE}. */
export let WOKE = 'wake'

/** A wake's budget. On the hosted Operator a container starts in about 9 s
 * and restores its kept files at about 26 MB a second: a sandbox keeping up
 * to about 900 MB of its own files wakes inside it. */
export let WAKE = 45_000

/** The stage sandbox_shell reports for the time the command it was given ran
 * in the container, app_test for the time the app's test code ran, and
 * code_mode for the time its script's own code ran beside its nested calls: how
 * long that takes is the caller's own doing, up to the timeout it was asked
 * for, so the tool's budget leaves it out and holds only what yaks.app spent
 * around it. */
export let RAN = 'command'

/** The stage code_mode reports for reading its script into modules (code-mode
 * mod.ts `compile`): the script's text, read before it runs. Its own stage,
 * apart from {@link COMPILED}: that is the compiler container's time, and a
 * script's read filed as compiler time would breach the compiler's budget. */
export let READ = 'compile'

/** The stage a connected MCP tool reports for the time its call to the
 * person's server took (workers/yak connected-mcp.ts `measureCall`), protocol
 * setup included where its session was cold: that server's own time, on
 * hardware nobody here runs, so the tool's budget leaves it out and holds
 * only what yaks.app spent around the call. */
export let REMOTE = 'mcp_call'

/** The stage a text reports for the time its phone provider took to take it
 * (workers/yak phones.ts `guarded`): a carrier's API, such as voip.ms or
 * Telnyx, answering a send on hardware nobody here runs. An approval link
 * texted from approval_request waited 2.2 to 5.4 s on it in December 2026
 * (bug f0bc77f8), so the tool's budget leaves it out and holds only what
 * yaks.app spent around the send. */
export let CARRIER = 'carrier'

/** The stage a release reports for the time the copy model took to
 * translate an app's words into the languages it offers (workers/yak
 * copy-files.ts `asking`): a model's time, which a deploy of changed words
 * waits on, about 2.2 s of an 11.5 s app_deploy in December 2026 (bug
 * ba8e874b), and a second request when a translation runs too wide for a
 * phone. The tool's budget leaves it out and holds only what yaks.app spent
 * around it. */
export let TRANSLATED = 'copy_model'

/** The stage a tool reports for the time the compiler's container spent on
 * the app's code once it was up (@yaks/esbuild/container `compiler`): a
 * service of its own, so the tool's budget leaves it out and the compile is
 * held to a budget of its own, {@link COMPILE}. The container's cold start
 * is reported as {@link WOKE}. */
export let COMPILED = 'compiler'

/** A compile's budget: the slowest seen beside a release, an app of pages
 * and a worker with npm packages, took about 12.5 s once its container was up. */
export let COMPILE = 15_000

/** The compiler's own Server-Timing entries as the stages a turn part's
 * budget reads: the container's time on the job as {@link COMPILED}, and
 * the rest of the call as {@link WOKE}: its container's cold start, and the
 * wake of the object holding it, which its `call` sees and its container
 * cannot: a cold object's fetch ran 3.7 s longer than its container
 * counted (bug 8afb4151). */
export let compilerStages = (header: string | null): string | null => {
  let ms = (name: string) =>
    Number(
      new RegExp(`(?:^|,\\s*)compiler_${name};dur=([\\d.]+)`).exec(
        header ?? '',
      )?.[1] ?? 0,
    )
  let container = ms('container'), start = ms('start'), call = ms('call')
  if (!container) return null
  let compiled = Math.max(0, container - start)
  let woke = Math.round(call ? Math.max(start, call - compiled) : start)
  return [
    ...woke ? [`${WOKE};dur=${woke}`] : [],
    `${COMPILED};dur=${Math.round(compiled)}`,
  ].join(', ')
}

// A stage reported more than once in a run, as a compile per test suite, is
// the sum of its entries.
let stageOf = (stages = '', name: string): number =>
  Math.round(
    entriesOf(stages).filter((e) => e.startsWith(`${name};`))
      .reduce((n, e) => n + Number(/;dur=([\d.]+)/.exec(e)?.[1] ?? 0), 0),
  )

// `open` and `run` wrap the stages inside them (agent-code.ts): counting them
// as well as what they hold would count that time twice, so the time they
// wrap that no inner stage names stays unnamed. `dispatch`, `queue` and
// `prepare` are measured up to the tool's start by the Operator (operator.ts
// observe), so they are not in its ms. Counts and positions are no time at all.
let OUTSIDE_OR_WRAPPING = new Set([
  'open',
  'run',
  'dispatch',
  'queue',
  'prepare',
])
let NOT_TIME = /^(at_|hops$|stmts$|r2$)|_(from|to|rows|heaviest)$/

/** The part of a call's time that no stage names: its ms less the time its
 * stages name. Stages that ran at once overlap, so their sum is a floor, not
 * a negative. */
export let unnamedOf = (ms: number, stages = ''): number => {
  let named = entriesOf(stages).reduce((sum, entry) => {
    let name = entry.split(';')[0]
    let dur = /;dur=([\d.]+)/.exec(entry)?.[1]
    return dur == null || OUTSIDE_OR_WRAPPING.has(name) || NOT_TIME.test(name)
      ? sum
      : sum + Number(dur)
  }, 0)
  return Math.max(0, Math.round(ms - named))
}

export let turnRows = (
  turn: Turn,
  { key, at, ...part }: Part,
  commit?: string,
): Bundle[] => {
  if (!minted(turn.turn)) return []
  let budget = budgetOf({ ...part, at })
  let started = new Date(at).toISOString()
  let row = turnPart({
    ...turn,
    ...part,
    at: started,
    ...commit ? { commit } : {},
    ...budget == null ? {} : { budget },
  }, key)
  let waited = stageOf(part.stages, WAITED)
  let called = stageOf(part.stages, CALLED)
  let browsed = stageOf(part.stages, BROWSED)
  let woke = stageOf(part.stages, WOKE)
  let ran = stageOf(part.stages, RAN)
  let compiled = stageOf(part.stages, COMPILED)
  let remote = stageOf(part.stages, REMOTE)
  let carrier = stageOf(part.stages, CARRIER)
  let translated = stageOf(part.stages, TRANSLATED)
  let read = stageOf(part.stages, READ)
  // A code_mode call's time no stage names (bug bdf400215b).
  let unnamed = part.name == 'code_mode' ? unnamedOf(part.ms, part.stages) : 0
  let ms = Math.round(part.ms)
  let name = part.name ? `${part.phase} ${part.name}` : part.phase
  // One step can serve several turns and is recorded in each: keyed by the
  // step, it is one occurrence however many turns it served.
  let step = key ?? row.entity.eid
  // A slow stretch of this part, as the tracker files it.
  let slow = (
    seed: string,
    what: string,
    took: number,
    limit: number,
    beside: string,
    asides: Record<string, number>,
  ) =>
    capture({
      name: 'Slow turn',
      message: `${what} took ${took} ms (budget ${limit} ms${beside})`,
    }, {
      sink: () => {},
      environment: 'production',
      commit,
      at: new Date(at + part.ms).toISOString(),
      eid: derivedEid(seed),
      during: { entity: turn.turn, kind: 'operator turn' },
      level: 'warning',
      fault: `operator turn|${what}`,
      tags: {
        trace: `/admin/operator-timings?turn=${turn.turn}`,
        turn: turn.turn,
        space_id: turn.space,
        session: turn.session,
        phase: part.phase,
        ms: took,
        budget: limit,
        ...asides,
        ...part.stages ? { stages: part.stages } : {},
      },
    })
  let asides = Object.fromEntries(
    Object.entries({
      waited,
      called,
      browsed,
      woke,
      ran,
      compiled,
      remote,
      carrier,
      translated,
      read,
      unnamed,
    })
      .filter((
        [, n],
      ) => n),
  )
  let said = [
    waited && `${waited} ms of waits it was asked for`,
    called && `${called} ms in the tools it called`,
    browsed && `${browsed} ms driving its browser`,
    woke &&
    (compiled
      ? `${woke} ms starting its compiler`
      : `${woke} ms waking its sandbox`),
    ran && `${ran} ms running its command`,
    compiled && `${compiled} ms in the compiler`,
    remote && `${remote} ms in the MCP server`,
    carrier && `${carrier} ms at the phone carrier`,
    translated && `${translated} ms in the copy model`,
    read && `${read} ms reading its script`,
    unnamed && `${unnamed} ms no stage named`,
  ].filter(Boolean)
  let beside = said.length ? `, beside ${said.join(' and ')}` : ''
  let own = ms - waited - called - browsed - woke - ran - compiled - remote -
    carrier - translated - read
  return [
    row,
    ...budget != null && own > budget
      ? slow(`slow|${step}`, name, ms, budget, beside, asides)
      : [],
    ...woke > WAKE
      ? slow(`${WOKE}|${step}`, `${name} ${WOKE}`, woke, WAKE, '', {})
      : [],
    ...compiled > COMPILE
      ? slow(
        `${COMPILED}|${step}`,
        `${name} ${COMPILED}`,
        compiled,
        COMPILE,
        '',
        {},
      )
      : [],
  ]
}

let duration = (value: unknown): value is number =>
  typeof value == 'number' && Number.isSafeInteger(value) &&
  value >= 0 && value <= 10 * 60_000

export let browserPart = (
  value: unknown,
  now = Date.now(),
): SeenTurnPart | undefined => {
  if (!value || typeof value != 'object') return
  let { turn, ms, at, name, received } = value as Record<string, unknown>
  if (
    typeof turn == 'string' && minted(turn) && duration(ms) &&
    typeof at == 'number' && Number.isSafeInteger(at) &&
    Math.abs(now - at) <= 24 * 60 * 60_000 &&
    (name === 'acknowledgment' || name === 'reply' || name === 'received' ||
      name === 'heard') &&
    (received === undefined || duration(received))
  ) return { turn, ms, at, name, received }
}

export let browserParts = (part: SeenTurnPart): Part[] => {
  let { at, name, ms } = part
  let receipt = name == 'received' ? ms : part.received
  return [
    ...receipt == null ? [] : [{ phase: 'send to store', at, ms: receipt }],
    ...name == 'received' ? [] : [{
      phase: name == 'reply'
        ? 'first word'
        : name == 'heard'
        ? 'reply heard'
        : 'acknowledgment',
      at,
      ms,
    }],
  ]
}
