// The `@yaks/billing/effects` facet: what a directory owes on a schedule for
// the plans and numbers its spaces hold. The work needs the host's phone
// companies, vault and letters, so the host does it where those are and a run
// only asks. Each is given when its run was owed, which a retry keeps.
import {
  effectInvocation,
  type Handlers,
  maintenance,
  patient,
} from '@yaks/effects'
import { bites } from '@yaks/fp'
import type { ByDay } from '@yaks/ui/chart'
import type { Counts } from './meter.ts'
import type { holders } from './space-held.ts'
import { unheard } from '@yaks/graph/errors'
import type { Eid } from '@yaks/graph'
import { asked, type Ended } from '@yaks/workerd/ended'

/** What an hour's one reading of the account says of a space. */
export type Reading = {
  space: Eid
  /** its apps' figures by eid, absent where only storage is measured */
  apps?: Record<Eid, { counts: Counts; days: ByDay }>
  /** other spaces' apps that keep files under this one's prefix */
  departed?: Parameters<typeof holders>[1]
}

/** The work a host does for a directory's schedules. */
export type Upkeep = {
  /** charge a held number's month, once for each `at` */
  month(line: Eid, at: string): Promise<Ended>
  /** go on releasing a number, and delete its row once it is released */
  release(row: Eid, at: string): Promise<Ended>
  /** begin and keep the trials of the Plus plan */
  trials(at: string): Promise<Ended>
  /** read what every space's apps used, up to `at` */
  reading(at: string): Promise<Ended<Reading[]>>
  /** write a space's meter from its reading, charging its files once for `at` */
  space(reading: Reading, at: string): Promise<Ended>
  /** the hour's work on bought numbers, and what has expired */
  numbers(at: string): Promise<Ended>
}

/** What a host lends @yaks/billing's effects. */
export type Lent = { upkeep?: Upkeep }

// How many spaces' runs one write owes: a write holds the directory.
let PAGE = 50

/** The effects of a directory whose host does its upkeep. */
export let effects = (_host: unknown, { upkeep }: Lent = {}): Handlers => {
  if (!upkeep) return {}
  let owed = (ask: (eid: Eid, at: string) => Promise<Ended>) =>
    maintenance(patient(
      ({ entity, at }) =>
        asked(() => ask(entity.eid, at ?? new Date().toISOString())),
      unheard,
    ))
  return {
    charge_number_month: owed((eid, at) => upkeep.month(eid, at)),
    finish_phone_release: owed((eid, at) => upkeep.release(eid, at)),
    keep_trials: owed((_eid, at) => upkeep.trials(at)),
    tend_numbers: owed((_eid, at) => upkeep.numbers(at)),
    // A reading cut off after some of its pages owes those spaces again, and a
    // space measured twice is charged once.
    read_meter: maintenance(patient(
      async ({ entity, at: owedAt, invocation }, _tx, write, attempt) => {
        let args = invocation?.args as
          | { at: string; reading: Reading }
          | undefined
        if (args?.reading) {
          await asked(() => upkeep.space(args.reading, args.at))
          return
        }
        let at = owedAt ?? new Date().toISOString()
        let readings = await asked(() => upkeep.reading(at))
        for (let page of bites(readings, PAGE)) {
          let runs = page.map((reading) =>
            effectInvocation('read_meter', entity.eid, undefined, {
              at,
              reading,
            })
          )
          await (attempt?.land ? attempt.land(runs) : write(runs))
        }
      },
      unheard,
    )),
  }
}
