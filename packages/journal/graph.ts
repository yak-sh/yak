// `@yaks/journal/graph` — what a server composed from a config file imports to
// switch the journal on. Its schema is the journal's append-only tables and
// the feed's short-lived one, which a writing host adds to its store; its
// plugins write a row per component every transaction touched that the
// vocabulary keeps as history, and a row per commit to the feed.
//
// `logFor` and `feedFor` are here rather than inside `plugins` because
// `@yaks/journal/tools` reads the same tables this plugin writes, and the feed
// below follows its own: one host, one log and one feed, bound in one place.
// Both write as the same host, which is what lets the feed leave out what this
// host wrote itself.

import type { Bundle, News, Plugin } from '@yaks/graph'
import {
  as,
  col,
  type Derived,
  type Driver,
  fn,
  type History,
  NOW,
  type Row,
  select,
  type Statements,
  statements,
  type Stmt,
  table,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { legacy, UPGRADE } from './legacy.ts'
import {
  ddl,
  journal,
  type Log,
  log,
  type Recording,
  type Rows,
} from './mod.ts'
import {
  type Feed,
  feedDdl,
  feeder,
  feedOf,
  filled,
  follow,
  type Heard,
  type Read,
} from './feed.ts'

let logs = new WeakMap<object, Log>()
let feeds = new WeakMap<object, Feed>()

/** What a log is bound to: the host's storage, its vocabulary, which names
 * what the log's rows record (./log.ts `LogOpts.vocab`), and the read
 * overrides its store was opened with, so a value the store keeps in another
 * form reads back the way the graph reads it (./log.ts `LogOpts.derived`). */
export type Bound = {
  storage: { statements?: Statements }
  vocab: Vocab
  derived?: Derived
  reader?: {
    statements?: {
      query: (
        statement: Stmt,
        opts?: { first?: boolean },
      ) => Row[] | Promise<Row[]>
    }
    storage?: { get: Read }
    tool?: (name: string, call: Bundle) => Promise<Bundle[]>
  }
}

let rowsOf = (host: Bound): Rows => {
  let sql = statements(host.storage)
  return (s: Stmt) => sql.query(s)
}

/** The log bound to a host: the three tables, read and written over that
 * host's storage transaction, as that host. The same host gets the same log. */
export let logFor = (host: Bound): Log => {
  let found = logs.get(host)
  if (!found) {
    logs.set(
      host,
      found = log({
        rows: rowsOf(host),
        vocab: host.vocab,
        derived: host.derived,
        versions: () => host.storage.statements?.versions,
        kept: () => host.storage.statements?.kept,
      }),
    )
  }
  return found
}

/** The feed bound to a host, written as the host its log writes as. The same
 * host gets the same feed. */
export let feedFor = (host: Bound): Feed => {
  let found = feeds.get(host)
  if (!found) {
    let rows = rowsOf(host)
    let read = host.reader?.statements
    feeds.set(
      host,
      found = feedOf({
        rows,
        // The feed's reads go ahead of every other read waiting on the
        // reader: a follower that waits in line behind a host's slow reads
        // falls past what the feed keeps, and missing commits sends every
        // consumer to read everything again, which makes the line longer.
        read: read && ((s) => read.query(s, { first: true })),
        host: logFor(host).host,
      }),
    )
  }
  return found
}

/** The journal's tables and the feed's, and the words of the host's
 * vocabulary (./names.ts), which a writing host adds with the rest of its
 * composed schema; a store an older journal made gains the columns it
 * predates there (@yaks/sqlite `grow`). */
export let schema = (host: { vocab: Vocab }): Stmt[] => [
  ...ddl(host.vocab),
  ...feedDdl(),
]

/**
 * Which aspects of history a config switches on (D-130964), each covering the
 * components not declared `journal: false`:
 *
 * - `attribution`: a `journal_change` row per component each transaction
 *   wrote or removed, under its `journal_tx` row (when, by whom, through what).
 * - `versions`: the store keeps every version a write replaces (@yaks/sqlite
 *   `History`), each naming its transaction. `branches: false` is a store that
 *   makes no branch, and has tables of versions only for what it keeps.
 *
 * Naming either turns history to them, each on unless set false:
 * `{"use": "@yaks/journal", "with": {"versions": true}}`. Naming neither is
 * the journal before versions, attribution with every value as a
 * `journal_field` row, until the box's journal moves into versions.
 * `{"with": {"components": ["space", "member"]}}` keeps the history of those
 * components alone, and `{"with": {"without": ["call"]}}` leaves those named
 * out, and `{"with": {"withoutOn": {"content": ["entry"]}}}` leaves a component
 * out on the entities carrying one named (./vocab.ts `revise`). `{"with": {"feed": false}}` writes no feed, for a store
 * no other host writes to (a Durable Object is its store's only host).
 */
export type Aspects = {
  attribution: boolean
  versions: boolean
  values: boolean
}

export let aspects = (options: Record<string, unknown> = {}): Aspects =>
  'attribution' in options || 'versions' in options
    ? {
      attribution: options.attribution !== false,
      versions: options.versions !== false,
      values: false,
    }
    : { attribution: true, versions: false, values: true }

/** What a store keeps versions with, where `versions` is on: the statement
 * that takes a transaction's id, as a `journal_tx` row whose writer the
 * journal fills in as it records the transaction, and the newest one's. */
export let history = (options?: Record<string, unknown>): History | undefined =>
  aspects(options).versions
    ? {
      clock: {
        t: 'insert',
        into: 'journal_tx',
        cols: ['ts'],
        rows: [[NOW]],
        returning: [col('id')],
      },
      tip: select({
        cols: [as(fn('max', col('id')), 'id')],
        from: table('journal_tx'),
      }),
      ...options?.branches === false ? { branches: false as const } : {},
    }
    : undefined

/** A store keeping versions requires the journal from then on: a writer
 * without it would change live rows and keep nothing they replaced. */
export let required = (options?: Record<string, unknown>): boolean =>
  aspects(options).versions

/** A store whose values were recorded by an older journal is moved to versions
 * (./upgrade.ts) before it opens keeping them: opened as it is, its history
 * would start over beside values nothing reads. */
export let refuses = (
  driver: Driver,
  options?: Record<string, unknown>,
): string | undefined =>
  aspects(options).versions && legacy(driver) ? UPGRADE : undefined

/** Bind the hooks over the tables the installer prepared: the journal,
 * recording what the host's vocabulary keeps as history, as its aspects say,
 * and the feed, carrying every commit to the other hosts. */
export let plugins = (
  host: Bound,
  options?: Record<string, unknown>,
): Plugin[] => {
  let a = aspects(options)
  // A branch's commits are recorded as its own, and reach no other host: the
  // feed carries main's.
  let mode = host.storage.statements?.mode
  let record: Recording = {
    changes: a.attribution,
    values: a.values,
    ...mode && 'branch' in mode ? { branch: mode.branch } : {},
  }
  return [
    journal(logFor(host), host.vocab, {
      record,
    }),
    ...mode || options?.feed === false ? [] : [feeder(feedFor(host))],
  ]
}

/** How often a host looks for what other hosts committed, in ms, unless the
 * config says (`{"use": "@yaks/journal", "with": {"every": 50}}`). */
export let EVERY = 200

/** What a feed hands what it heard to, all of it at once; it may take its
 * time, and what is heard meanwhile waits for the next call. */
export type Each = (news: News) => void | Promise<void>

/** How many times news the consumer failed on is offered again before it is
 * reported and passed over, so news that can never be taken does not hold
 * back everything after it; the consumer is then told it missed some. */
export let TRIES = 5

/**
 * The commits other hosts made to this store, handed to `each` as bundles of
 * what each wrote, its values read from the graph as they stand (./feed.ts
 * `filled`), oldest first, from the moment `each` is given until the
 * returned function is called or the host stops; or from the place `from`, a
 * `News.seq` an earlier host was handed, so it takes up where that one left.
 * What a subscription registry
 * or a cache is fed so it also sees writes its own graph did not make: a `yak`
 * command's beside `yak serve`, or a worker's serving the effects role.
 * Whatever goes wrong on the way is the host's to report.
 *
 * The feed is read every `every` ms however long the consumer takes, so a
 * slow consumer is handed more at once rather than left behind what the store
 * keeps (./feed.ts `KEEP`). What still never reaches it (a process asleep past
 * that, news passed over) comes with `missed`, and the consumer reads again
 * what it holds: it ends up correct on its own.
 *
 * A look reads through the host's reader, and the consumer may take its time:
 * stopping cancels the next look, and the host's release (`defer`) waits out
 * the one under way, so no read outlives the plugins into a closed reader.
 * A host whose options say `feed: false` is offered none.
 */
export let feed = (
  host: Bound & {
    storage: { get: Read }
    stopping: AbortSignal
    report?: (error: unknown) => void | Promise<void>
    defer?: (release: () => void | Promise<void>) => void
  },
  options: { every?: number; timer?: Timer; feed?: boolean } = {},
): ((each: Each, from?: number) => () => void) | undefined =>
  options.feed === false
    ? undefined
    : (each: Each, from?: number): () => void => {
      let every = options.every ?? EVERY
      let timer = options.timer ?? later
      let told = (error: unknown) =>
        host.report
          ? void host.report(error)
          : console.error('@yaks/journal feed —', error)
      let missed = false
      // Taking up another host's place: a gap there is no fault of this one,
      // and the consumer is told once it has caught up, even with nothing.
      let resuming = from != null
      let caught = false
      let next = follow(feedFor(host), {
        from,
        missed: (n) => {
          missed = true
          if (resuming) return
          told(new Error(`the feed pruned ${n} commits before they were read`))
        },
      })
      let heard: Heard[] = []
      let tries = 0
      let taking: Promise<void> | undefined
      let cancel = () => {}
      let stopped = false
      // One call at a time, so the consumer is never handed a transaction out of
      // order. News it fails on (a store busy for a moment) is offered again at
      // the next look, ahead of everything heard after it.
      let take = async () => {
        while ((heard.length || missed || caught) && !stopped) {
          let [said, was, first] = [heard, missed, caught]
          heard = []
          missed = false
          caught = false
          try {
            let applied = await filled(
              said.map((h) => h.wrote),
              (e, c) =>
                host.reader?.storage
                  ? host.reader.storage.get(e, c)
                  : host.storage.get(e, c),
            )
            await each({ applied, missed: was, seq: said.at(-1)?.seq })
            tries = 0
          } catch (err) {
            if (++tries < TRIES) {
              heard = [...said, ...heard]
              missed ||= was
              caught ||= first
              break
            }
            tries = 0
            missed = true
            told(
              new Error('the feed passed over what it heard', { cause: err }),
            )
          }
        }
      }
      // A read that fails is tried again at the next look, since the cursor moves
      // only past what was read.
      let looking: Promise<unknown> | undefined
      let look = () => looking = looked()
      let looked = async () => {
        try {
          heard.push(...await next())
          if (resuming) caught = true
          resuming = false
        } catch (err) {
          told(err)
        }
        let started = !taking && (heard.length || missed || caught)
          ? taking = take().finally(() => taking = undefined)
          : undefined
        if (!stopped) cancel = timer(look, every)
        return started
      }
      let stop = () => {
        stopped = true
        cancel()
      }
      host.defer?.(async () => {
        stop()
        await looking
        await taking
      })
      if (host.stopping.aborted) return stop
      host.stopping.addEventListener('abort', stop, { once: true })
      cancel = timer(look, every)
      return stop
    }

/** What a feed schedules its next look with, and how it cancels it. */
export type Timer = (
  fn: () => void | Promise<void>,
  ms: number,
) => () => void

let later: Timer = (fn, ms) => {
  let id = setTimeout(fn, ms)
  return () => clearTimeout(id)
}
