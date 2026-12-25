// Tracker stores compose the portable graph and downstream effect pool. Intake
// preserves reporter eids; bounded passes leave unfinished effects recoverable.

import type { Bundle, Comp, Graph, Plugin, Storage } from '@yaks/graph'
import { graph } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import { PROVENANCE } from '@yaks/graph/provenance'
import { CallError } from '@yaks/tools/errors'
import { type Sender, sending } from '@yaks/mail'
import { tick } from '@yaks/wake'
import { effects } from '@yaks/effects'
import { settling } from '@yaks/effects/tools'
import { computed } from '../vocab.ts'
import { configured } from '@yaks/host/config'
import { wordsOf } from '@yaks/host/words'
import { config as speaks, facets } from './config.ts'
import { effects as handlers, type Options } from '../effects.ts'
import { attemptEid } from '../mod.ts'
import { ingest } from '../intake.ts'
import { caught, origin, type Sink, withheld } from '../report.ts'
import { bug, bugs, runs } from '../tools.ts'
import { survivor } from '../merge.ts'
import { send, wake } from '../digest.ts'
import { derivedEid } from '@yaks/graph/identity'
import { type Explanation, resolutions } from '../resolution.ts'
import {
  after,
  and,
  conjoin,
  eq,
  every,
  limit,
  order,
  parse,
  present,
} from '@yaks/query'

export { platform } from '../remote.ts'
let words = wordsOf(
  configured(speaks).map(([plugin, options]) => [
    facets[plugin],
    options,
    plugin,
  ]),
  undefined,
  { implicit: false },
)
export let vocab: Vocab = words.vocab
export let options: {
  computed: typeof computed
  derived: typeof words.derived
} = { computed, derived: words.derived }
/** Where a store keeps a few facts of its own beside the graph (@yaks/sqlite
 * `meta`): the tracker keeps its bugs' tag there. */
export type Kept = {
  get: (k: string) => string | undefined
  set: (k: string, v: string) => void
}
export type Config = Options & {
  sink: Sink
  sender?: Sender
  /** where the bugs' tag is kept, so the instance a Durable Object wakes as
   * after hibernating answers a reader as the one before did; without it,
   * the tag lives as long as the store */
  kept?: Kept
  /** How the pool writes how a run ended while the object refuses
   * statements (@yaks/effects `PoolOpts.free`). */
  free?: <T>(write: () => Promise<T>) => Promise<T>
}
// What a reader of the bugs needs to read again: a commit that writes
// anything beyond the effect pool's and the scheduler's bookkeeping, where a
// finished run's delete says what it was by its guard (`$was`). Each such
// commit moves the store's tag in its own transaction, and the bugs door
// answers a reader that sends the tag it holds with 304, reading only the
// tag (door.ts). The tag is `era.count`; an era begins where no count was
// kept before.
//
// Beside the tag the store keeps the moves: the entities each such commit
// wrote, under the count it moved the tag to, so a reader holding an older
// tag of this era is told which to read again instead of reading every bug
// (door.ts `since`). An occurrence, and what came with it, moves its bug,
// whose counts it changes. The moves keep the latest `MOVES` entities; a tag
// from before the oldest they dropped is answered whole.
// The tool that writes each mark a door asks for but a fixer's.
let tools = {
  resolved: 'bug_resolve',
  archived: 'bug_archive',
  reopened: 'bug_reopen',
} as const
let STAMPS = new Set(['entity', ...PROVENANCE])
// A deploy's probe moves no bug, arriving, grouped or cleared away.
let BOOKKEEPING = new Set([
  'effect',
  'lease',
  'worker',
  'wake',
  'fired',
  'probe',
])
let TAG = 'bugs-tag', MOVED = 'bugs-moved', MOVES = 1000
let only = (names: string[]) =>
  names.length > 0 && names.every((k) => BOOKKEEPING.has(k))
// A trace is read through its own doors (`traces`, `trace`), never the bugs',
// and a probe through the canary's. That a service answered moves no bug.
let APART = ['trace', 'span', 'probe', 'timing', 'turn_part', 'outside']
let news = (b: Bundle) =>
  b.$delete
    ? !only(Object.keys(b.$was ?? {}))
    : !APART.some((k) => k in b) && !Object.keys(b).every((k) =>
      STAMPS.has(k) || k[0] == '$' || BOOKKEEPING.has(k)
    )
let OCCURRENCE = [
  'error',
  'exception',
  'during',
  'breadcrumbs',
  'reached',
  'request',
]
let moving = (b: Bundle): string | undefined => {
  if (b.bug || !OCCURRENCE.some((k) => k in b)) return b.entity.eid
  let bug = (b.error as Comp | undefined)?.bug
  return typeof bug == 'string' ? bug : undefined
}

/** The entities moved in an era, each with the count of its latest move,
 * oldest first; nothing that moved after `floor` has been dropped. */
export type Moves = { era: string; floor: number; moves: [string, number][] }

/** The moves once the commit counted `n` moved `eids`, keeping the `most`
 * latest; the floor rises to the latest count it drops.
 *
 * ```ts
 * import { moved } from './core.ts'
 * import { equal } from '@yaks/testing'
 * let one = moved({ era: 'a', floor: 0, moves: [['x', 1], ['y', 2]] }, 3, ['x'])
 * equal(one.moves, [['y', 2], ['x', 3]])
 * equal(moved(one, 4, ['z'], 2), { era: 'a', floor: 2, moves: [['x', 3], ['z', 4]] })
 * ```
 */
export let moved = (
  log: Moves,
  n: number,
  eids: string[],
  most = MOVES,
): Moves => {
  let now = new Set(eids)
  let moves = [
    ...log.moves.filter(([eid]) => !now.has(eid)),
    ...[...now].map((eid): [string, number] => [eid, n]),
  ]
  let gone = moves.splice(0, Math.max(0, moves.length - most))
  return { ...log, floor: Math.max(log.floor, gone.at(-1)?.[1] ?? 0), moves }
}

/** What moved after count `m`, or undefined when the moves no longer reach
 * back that far.
 *
 * ```ts
 * import { since } from './core.ts'
 * import { equal } from '@yaks/testing'
 * let log = { era: 'a', floor: 2, moves: [['x', 3], ['z', 4]] as [string, number][] }
 * equal([since(log, 3), since(log, 4), since(log, 1)], [['z'], [], undefined])
 * ```
 */
export let since = (log: Moves, m: number): string[] | undefined =>
  m < log.floor ? undefined : log.moves.filter(([, n]) => n > m).map(([e]) => e)

let era = () => crypto.randomUUID().slice(0, 8)
let memory = (): Kept => {
  let held = new Map([[TAG, `${era()}.0`]])
  return { get: (k) => held.get(k), set: (k, v) => void held.set(k, v) }
}
// A tag's era and count, as the store keeps it or a reader sends it back
// (quoted, and marked weak once Cloudflare compressed the answer).
let counted = (tag?: string): [string, number] | undefined => {
  let [at, n] = tag?.replace(/^W\//, '').replaceAll('"', '').split('.') ?? []
  return at && Number.isSafeInteger(Number(n)) ? [at, Number(n)] : undefined
}
let tagging = (kept: Kept = memory()) => {
  // The era's moves; a store that kept none of them knows none before `n`.
  let log = (at: string, n: number): Moves => {
    let held: Moves | undefined
    try {
      held = JSON.parse(kept.get(MOVED) ?? 'null') ?? undefined
    } catch { /* kept by no release that wrote this shape */ }
    return held?.era == at && Array.isArray(held.moves)
      ? held
      : { era: at, floor: n, moves: [] }
  }
  let plugin: Plugin = {
    name: '@yaks/tracker/tag',
    hooks: {
      commit: (bundles) => {
        let some = bundles.filter(news)
        if (some.length) {
          let [at, n] = counted(kept.get(TAG)) ?? [era(), 0]
          kept.set(TAG, `${at}.${n + 1}`)
          let eids = some.map(moving).filter((e): e is string => !!e)
          if (eids.length) {
            kept.set(MOVED, JSON.stringify(moved(log(at, n), n + 1, eids)))
          }
        }
        return bundles
      },
    },
  }
  return {
    plugin,
    tag: () => `"${kept.get(TAG) ?? '0'}"`,
    since: (tag: string) => {
      let [at, n] = counted(kept.get(TAG)) ?? []
      let held = counted(tag)
      return at && held?.[0] == at ? since(log(at, n!), held[1]) : undefined
    },
  }
}

/** What a mark says beside its bug. */
export type Said = Partial<Explanation> & {
  task?: string
  reason?: string
  settle?: boolean
  session?: string
  outcome?: string
  commits?: string
}

/** One scope's tracker: its graph, and what its doors and alarm do with it. */
export type TrackerStore = {
  graph: Graph
  tag: () => string
  since: (tag: string) => string[] | undefined
  ingest: (rows: Bundle[]) => ReturnType<typeof ingest>
  drain: (now?: number, capacity?: () => boolean) => Promise<void>
  markErrors: (
    app: string,
    eids: string[],
    mark: 'notified' | 'archived',
    remove?: boolean,
    fixed?: string[],
  ) => Promise<number>
  settle: (
    eids: string[],
    reason?: string,
    said?: Explanation,
  ) => Promise<number>
  scrub: (eids: string[]) => Promise<number>
  schedule: (now?: number) => Promise<void>
  digest: (address: string, now?: number) => Promise<void>
  next: (now?: number) => Promise<number | null>
  traces: (
    app?: string,
    count?: number,
    cursor?: string,
  ) => Promise<{ rows: Bundle[]; next?: string }>
  trace: (
    eid: string,
    count?: number,
    cursor?: string,
  ) => Promise<{ trace: Bundle; spans: Bundle[]; next?: string } | undefined>
  bugs: (
    app?: string,
    query?: string,
    count?: number,
  ) => ReturnType<typeof bugs>
  bug: (
    eid: string,
    size?: number,
    cursor?: string,
  ) => ReturnType<typeof bug>
  unseen: (app?: string) => Promise<Bundle[]>
  mark: (
    bug: string,
    name: 'resolved' | 'archived' | 'taken' | 'reopened' | 'fix_attempt',
    said?: Said,
  ) => Promise<void>
  retry: (of: string) => Promise<number>
  drop: (of: string) => Promise<number>
}

export let store = (storage: Storage, config: Config): TrackerStore => {
  let tags = tagging(config.kept)
  let report = (error: unknown) => {
    if (config.report) void config.report(error)
    else {
      void caught(error, {
        sink: config.sink,
        ...origin('yak-tracker', undefined, 'Tracker.effect'),
      })
    }
  }
  let fx = effects(vocab, {
    singleOwner: true,
    defer: true,
    max: 4,
    // With no resolver, grouping has already written the frames and the place
    // they put the bug: a run to resolve them again would write nothing.
    disabled: config.enrich ? [] : ['error_frames'],
    free: config.free,
    write: (rows) => g.apply(rows, { trusted: true }),
    report,
  })
  let g = graph({
    vocab,
    storage,
    plugins: [fx, resolutions(), tags.plugin],
  })
  fx.handle({
    ...handlers({ graph: g }, config),
    ...config.sender
      ? { mail_post: sending({ sender: config.sender, report }) }
      : {},
  })
  let read = (app?: string, query = '.bug', count = 50) =>
    g.read(
      and(
        parse(query),
        ...app ? [eq('bug.app', app)] : [],
        every(),
        limit(Math.min(Math.max(count, 1), 100)),
      ),
    )
  // The effect runs `of` names, settled as effect_retry or effect_drop
  // settles them in a box graph. How many it wrote.
  let rewrite = async (act: 'retry' | 'drop', of: string) => {
    let bundles = await settling(g, vocab, act, of)
    if (bundles.length) await g.apply(bundles, { trusted: true })
    return bundles.length
  }
  // What a mark says beside the bug: a resolution's explanation, an archival's
  // reason, or the task a fixer took it for. A reopening says nothing: it takes
  // a resolution back.
  let mark = async (
    bug: string,
    name: 'resolved' | 'archived' | 'taken' | 'reopened' | 'fix_attempt',
    said: Said = {},
  ): Promise<void> => {
    // A fixer's mark has no tool: only heal writes it, through this door.
    if (name == 'taken' || name == 'fix_attempt') {
      let row = await survivor(g, bug)
      if (!row?.bug) throw new CallError('bug', `not a bug: ${bug}`)
      if (name == 'fix_attempt') {
        let { session = '', outcome, commits } = said
        let eid = attemptEid(row.entity.eid, session)
        let [held] = await g.get([eid], ['fix_attempt'])
        let old = held?.fix_attempt as Comp | undefined
        if (old?.outcome == outcome && old?.commits == commits) return
        return void await g.apply([{
          entity: { eid },
          fix_attempt: { bug: row.entity.eid, session, outcome, commits },
        }], { trusted: true })
      }
      return void await g.apply([{
        entity: { eid: row.entity.eid },
        taken: said.task ? { task: said.task } : {},
      }], { trusted: true })
    }
    let call: Bundle = {
      entity: { eid: crypto.randomUUID() },
      call: { args: { ...said, bug } },
    }
    let patch = await runs()[tools[name]](call, g)
    await g.apply(patch, { trusted: true })
  }
  return {
    graph: g,
    /** The bugs' tag: it moves with every commit a reader may need to see. */
    tag: tags.tag,
    /** The entities that moved since a tag of this store, the latest last,
     * or undefined when the store no longer knows. */
    since: tags.since,
    ingest: (rows: Bundle[]) => ingest(g, rows),
    // One aborted pool pass handles a bounded window. Several passes let
    // grouping's newly owed notifications finish in this wake too, and work
    // a backlog off: at four passes a wake the object grouped five
    // occurrences a second, and new failures waited behind an outage's tens
    // of thousands (2026-11-10).
    drain: async (now = Date.now(), capacity = () => true) => {
      if (!capacity()) return
      await tick(g, now)
      await fx.work(g, undefined, { passes: 32, while: capacity })
    },
    // Published app_errors archives occurrences and stamps agent delivery,
    // separately from a bug's mail notification and resolution.
    markErrors: async (
      app: string,
      eids: string[],
      mark: 'notified' | 'archived',
      remove = false,
      fixed: string[] = [],
    ) => {
      let found = (await g.get(eids)).filter((row) =>
        row.error && row.during &&
        (row.during as Comp).app == app
      )
      if (found.length) {
        await g.apply(
          found.map((row) => ({
            entity: row.entity,
            [mark]: remove
              ? null
              : mark == 'archived' && fixed.includes(row.entity.eid)
              ? { reason: 'Fixed' }
              : {},
          })),
          { trusted: true },
        )
      }
      return found.length
    },
    // The platform's resolution of a bug these occurrences stand for
    // (@yaks/tracker/effects `settle`): they are archived as their owner's
    // `fixed` would archive them, for the resolution's reason, and a bug of
    // theirs left with no open occurrence is resolved with its explanation.
    // A platform on the release before passes no explanation.
    settle: async (eids: string[], reason?: string, said?: Explanation) => {
      let rows = (await g.get(eids)).filter((row) => row.error && row.during)
      let found = rows.filter((row) => !row.archived)
      if (found.length) {
        await g.apply(
          found.map((row) => ({
            entity: row.entity,
            archived: reason ? { reason } : {},
          })),
          { trusted: true },
        )
      }
      if (said) {
        let owners = new Set(rows.map((row) => String((row.error as Comp).bug)))
        for (let bug of await g.get([...owners])) {
          if (!bug.bug || bug.resolved || bug.archived) continue
          let [open] = await g.read(
            and(eq('error.bug', bug.entity.eid), parse('!archived'), limit(1)),
          )
          if (!open) await mark(bug.entity.eid, 'resolved', said)
        }
      }
      return found.length
    },
    // Rows captured before capture withheld the credentials an address
    // carries (@yaks/tracker/report `withheld`), withheld now: each component
    // that held one is written again without it. How many rows it wrote.
    scrub: async (eids: string[]) => {
      let patches = (await g.get(eids)).flatMap((row) => {
        let clean = withheld(row)
        let moved = Object.keys(row).filter((name) =>
          JSON.stringify(row[name]) != JSON.stringify(clean[name])
        )
        return moved.length
          ? [{
            entity: { eid: row.entity.eid },
            ...Object.fromEntries(moved.map((name) => [name, clean[name]])),
          }]
          : []
      })
      if (patches.length) await g.apply(patches, { trusted: true })
      return patches.length
    },
    // The daily digest's wake, written once: a recurring wake moves itself.
    schedule: async (now = Date.now()) => {
      let row = wake(now)
      let [held] = await g.get([row.entity.eid], ['wake'])
      if (!held?.wake) await g.apply([row], { trusted: true })
    },
    // Today's digest, now, to `address` beside its daily recipient: how a
    // check reads the letter without waiting for the morning.
    digest: async (address: string, now = Date.now()) => {
      let to = derivedEid(`tracker-digest-to|${address}`)
      let [held] = await g.get([to], ['email'])
      if ((held?.email as Comp | undefined)?.address != address) {
        await g.apply([{ entity: { eid: to }, email: { address } }], {
          trusted: true,
        })
      }
      await send(
        g,
        now,
        { ...config, to, key: new Date(now).toISOString() },
        (e) => void config.report?.(e),
      )
    },
    // Only composed handlers can make progress (@yaks/effects `next`), so an
    // unknown or disabled errand keeps no otherwise idle object awake. Behind
    // a backlog it is one read that stops at its first run.
    next: async (now = Date.now()): Promise<number | null> => {
      let run = await fx.next(g, now)
      let [wake] = await g.read(
        '.wake.at>=1970-01-01T00:00:00Z .order=wake.at .limit=1 .fields=wake.at',
      )
      let at = wake
        ? Date.parse(String((wake.wake as Comp | undefined)?.at)) || now
        : Infinity
      let next = Math.min(run ?? Infinity, at)
      return Number.isFinite(next) ? Math.max(now + 1000, next) : null
    },
    // Trace reads are bounded separately from intake; a large capture is read
    // as pages of span entities, preserving each metric component unchanged.
    traces: async (app?: string, count = 50, cursor?: string) => {
      let n = Math.min(Math.max(count, 1), 100)
      let rows = await g.read(and(
        present('trace'),
        ...app ? [eq('during.app', app)] : [],
        every(),
        order('-trace.at'),
        ...cursor ? [after(cursor)] : [],
        limit(n + 1),
      ))
      return {
        rows: rows.slice(0, n),
        ...rows.length > n ? { next: rows[n - 1].entity.eid } : {},
      }
    },
    trace: async (eid: string, count = 100, cursor?: string) => {
      let [trace] = await g.get([eid])
      if (!trace?.trace) return undefined
      let n = Math.min(Math.max(count, 1), 100)
      let spans = await g.read(and(
        eq('span.trace', eid),
        every(),
        order('entity.eid'),
        ...cursor ? [after(cursor)] : [],
        limit(n + 1),
      ))
      return {
        trace,
        spans: spans.slice(0, n),
        ...spans.length > n ? { next: spans[n - 1].entity.eid } : {},
      }
    },
    bugs: (app?: string, query = '.bug', count = 50) =>
      bugs(g, parse(conjoin(query, app ? `.bug.app=${app}` : '')), count),
    bug: (eid: string, size?: number, cursor?: string) =>
      bug(g, eid, size, cursor),
    unseen: async (app?: string) =>
      await read(app, '.bug.status=open !notified'),
    mark,
    // Failed runs `of` names (a handler, or one run's id) back to pending with
    // a fresh allowance, once their cause is fixed: the write @yaks/effects'
    // effect_retry applies, for the pool's next pass. How many it put back.
    retry: (of: string) => rewrite('retry', of),
    // Runs no one owes any more deleted: failed ones, and pending ones whose
    // handler the tracker no longer declares (effect_drop's write). How many.
    drop: (of: string) => rewrite('drop', of),
  }
}
