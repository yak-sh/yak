// The `@yaks/billing/effects` facet: what a directory owes on a schedule for
// the plans and numbers its spaces hold. The work needs the host's phone
// companies, vault and letters, so the host does it where those are and a run
// only asks. Each is given when its run was owed, which a retry keeps.
import { type Handlers, maintenance, patient } from '@yaks/effects'
import { unheard } from '@yaks/graph/errors'
import type { Eid } from '@yaks/graph'
import { asked, type Ended } from '@yaks/workerd/ended'

/** The work a host does for a directory's schedules. */
export type Upkeep = {
  /** charge a held number's month, once for each `at` */
  month(line: Eid, at: string): Promise<Ended>
  /** go on releasing a number, and delete its row once it is released */
  release(row: Eid, at: string): Promise<Ended>
  /** begin and keep the trials of the Plus plan */
  trials(at: string): Promise<Ended>
}

/** What a host lends @yaks/billing's effects. */
export type Lent = { upkeep?: Upkeep }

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
  }
}
