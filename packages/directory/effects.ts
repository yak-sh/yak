// The `@yaks/directory/effects` facet. In the stack that keeps the directory, a
// trash or restore mark delivered to every store it puts to sleep or wakes,
// through the child stacks the host lends, the edge purge a write owes, and
// what a seat moving owes. In a child stack, what it tells its directory after
// a write: an entity that died, for the space's other apps, and an upload no
// row names any more.
import { line } from '@yaks/query'
import type { Bundle, Eid } from '@yaks/graph'
import {
  effectInvocation,
  type Handlers,
  maintenance,
  patient,
} from '@yaks/effects'
import { asked, type Ended } from '@yaks/workerd/ended'
import { unheard } from '@yaks/graph/errors'
import { type Clock, system } from '@yaks/fp'
import type { Exclusion } from '@yaks/backup/exclusions'
import { Unavailable } from '@yaks/cloudflare/api'
import type { Children } from '@yaks/host/children'
import type { Options } from '@yaks/store/lent'
import { type Lexicons, telling } from './lexicon.ts'
import { delivered } from './trash.ts'
import { outbox } from './erasure-outbox.ts'
import { checkStores } from './store-alarm.ts'
import { type Pages, purging } from './pages-effects.ts'
import { seating, type Seats } from './seats-effects.ts'

/** What a host lends a child stack to tell its directory through. */
export type Lent = {
  /** tell the space's other apps of these deaths */
  mourn?: (died: Eid[]) => Promise<unknown>
  /** move the app's mark that an upload is served no more */
  withdraw?: () => Promise<unknown>
  /** the directory's kill sweep */
  kills?: Kills
  /** the hourly check of the stores whose alarm is past its time */
  alarms?: Alarms
  /** the directory's daily trash pass */
  trash?: Trash
  /** where the erasures a backup must leave out are published */
  erasures?: Erasures
  /** the nightly backup */
  backup?: Backup
  /** the edge purge a write owes */
  pages?: Pages
  /** what a seat moving asks for */
  seats?: Seats
  /** the store's words and who keeps them */
  lexicon?: Lexicons
}

/** One piece of the trash pass: an expired thing to erase, an abandoned
 * (`idle`) space to trash, an `erasure` recorded for a backup and left
 * unfinished, or the bytes nothing names (`pins`). */
export type TrashPiece = {
  kind: 'space' | 'number' | 'app' | 'idle' | 'erasure' | 'pins'
  eid?: Eid
}

/** The trash pass as its host does it, where the keys it needs are. */
export type Trash = {
  /** every piece due at `at` */
  due(at: string): Promise<Ended<TrashPiece[]>>
  /** do one, if it is still due */
  collect(piece: TrashPiece, at: string): Promise<Ended>
}

/** Where a recorded erasure is published, as its host does it. */
export type Erasures = {
  /** resolves once a restore can read it */
  exclude(event: Exclusion): Promise<Ended>
  /** told of one still unsent after an hour */
  report?: (error: unknown) => void
  clock?: Pick<Clock, 'now'>
}

/** The nightly backup as its host does it. */
export type Backup = {
  /** take tonight's one step on; `more` asks for another at once */
  step(): Promise<Ended<{ more: boolean }>>
  clock?: Pick<Clock, 'now'>
}

/** What the alarm check asks the stores through. */
export type Alarms = {
  children: Children
  report: (error: unknown, store: string) => void
  now?: () => number
}

/** The kill sweep as its host does it, where Cloudflare's tokens are. */
export type Kills = {
  /** report the kills since `through`: how far it read, null for nothing */
  swept(through: string | null): Promise<Ended<string | null>>
}

// Upkeep tried again until it is taken, at least `after` ms apart.
let told = (run: (eid: Eid) => Promise<unknown>, after: number) =>
  maintenance(async (event, _tx, _write, attempt) => {
    try {
      await run(event.entity.eid)
    } catch (error) {
      await attempt?.progressed()
      throw Object.assign(
        error instanceof Error ? error : new Error(String(error)),
        { retry: { after } },
      )
    }
  })

/** Each effect whose loan the host gives. */
export let effects = (
  _host: unknown,
  {
    store,
    mourn,
    withdraw,
    kills,
    alarms,
    trash,
    erasures,
    backup,
    pages,
    seats,
    lexicon,
  }:
    & Partial<Options>
    & Lent = {},
): Handlers => ({
  ...trashing(store?.directory),
  ...pages ? purging(pages) : {},
  ...seats ? seating(seats, silent) : {},
  ...kills ? { report_kills: killing(kills) } : {},
  ...alarms ? { check_alarms: checking(alarms) } : {},
  ...trash ? { collect_trash: collecting(trash) } : {},
  ...erasures ? { send_erasures: excluding(erasures) } : {},
  ...backup ? { run_backup: backing(backup) } : {},
  ...lexicon ? telling(lexicon) : {},
  // A death is the whole space's. Retried until every sibling takes it: a
  // sibling still on older code answers it missing for a while.
  ...mourn ? { notify_deaths: told((eid) => mourn([eid]), 60_000) } : {},
  // An upload no row names is served no more: the gateway keeps whether each
  // upload is served under its app's mark, which this moves. Until the
  // directory takes it the gateway goes on answering yes. The bytes stay, for
  // recovery.
  ...withdraw ? { delete_upload: told(() => withdraw(), 5_000) } : {},
})

// Cloudflare or a service of ours not answering for now.
let silent = (error: unknown) => error instanceof Unavailable || unheard(error)

// Each piece is a run of its own, so one that fails is tried again alone, and
// one left unfinished is due again the next day.
let collecting = (trash: Trash) =>
  maintenance(patient(async ({ entity, at, invocation }, _tx, write) => {
    let args = invocation?.args as
      | { at: string; piece: TrashPiece }
      | undefined
    if (args?.piece) {
      await asked(() => trash.collect(args.piece, args.at))
      return
    }
    let now = at ?? new Date().toISOString()
    let pieces = await asked(() => trash.due(now))
    await write(
      pieces.map((piece) =>
        effectInvocation('collect_trash', entity.eid, undefined, {
          at: now,
          piece,
        })
      ),
    )
  }, silent))

let HOUR = 60 * 60_000

// In order, since a later one is refused while an earlier one is unsent. There
// is no last try: an exclusion given up on would bring erased data back.
let excluding = (
  { exclude, report = console.error, clock = system }: Erasures,
) =>
  maintenance(async (_event, tx, write, attempt) => {
    let box = outbox({
      read: async (q) => await tx.read(q) as Bundle[],
      apply: async (rows) => await write(rows),
    }, { now: clock.now })
    for (let event = await box.next(); event; event = await box.next()) {
      let { at, seq, id } = event
      try {
        await asked(() => exclude(event!))
      } catch (error) {
        let late = clock.now() - at > HOUR
        if (late) {
          report(
            new Error(`backup erasure ${seq} is still unsent`, {
              cause: error,
            }),
          )
        }
        await attempt?.progressed()
        throw Object.assign(
          error instanceof Error ? error : new Error(String(error)),
          { retry: { after: late ? 600_000 : 60_000 } },
        )
      }
      await box.sent(id)
    }
  })

// One run carries a night: each step is saved, then the run waits its turn for
// the next. A step that fails goes on from what was saved for a day, after
// which the night has ended, and the monitor hears of it from the night itself.
let backing = ({ step, clock = system }: Backup) =>
  maintenance(async ({ at }, _tx, _write, attempt) => {
    try {
      let { more } = await asked(() => step())
      if (!more) return
      if (!attempt?.defer) throw new Error('run_backup waits only pooled')
      await attempt.progressed()
      await attempt.defer(1, 'Copying the next part of the backup')
    } catch (error) {
      if (clock.now() - Date.parse(at ?? '') > 24 * HOUR) throw error
      await attempt?.progressed()
      throw Object.assign(
        error instanceof Error ? error : new Error(String(error)),
        { retry: { after: 300_000 } },
      )
    }
  })

let killing = (kills: Kills) =>
  maintenance(patient(async ({ entity }, tx, write) => {
    let [row] = await tx.get([entity.eid], ['sweep'])
    let sweep = row?.sweep as { through?: string | null } | undefined
    if (!sweep) return
    let through = await asked(() => kills.swept(sweep.through ?? null))
    if (through) await write([{ entity, sweep: { through } }])
  }, silent))

let checking = ({ children, report, now = Date.now }: Alarms) =>
  maintenance(patient(async (_event, tx) => {
    await checkStores({
      children,
      report,
      now: now(),
      read: async (q) => await tx.read(q) as Bundle[],
    })
  }, silent))

// `notify_trash`, where the host lends the directory its children.
let trashing = (directory: Options['store']['directory']): Handlers => {
  let children = directory?.children
  if (!children) return {}
  return {
    notify_trash: async (event, tx, _write, attempt) => {
      try {
        let [row] = await tx.get([event.entity.eid])
        if (!row || row.tombstone) return
        if (row.space && !row.trashed) {
          await directory?.revived?.(row.entity.eid)
        }
        let apps: Bundle[] = row.app ? [row] : row.space
          ? await tx.read(
            line`.app.space=${row.entity.eid} .app`,
          ) as Bundle[]
          : []
        for (let app of apps) {
          await delivered(children, tx, app.entity.eid)
        }
      } catch (error) {
        // This acknowledgement is mandatory, not a best-effort action with
        // three attempts. Keep its durable run pending with bounded backoff
        // until the store answers, even after repeated outages.
        await attempt?.progressed()
        throw Object.assign(
          error instanceof Error ? error : new Error(String(error)),
          { retry: { after: 60000 } },
        )
      }
    },
  }
}
