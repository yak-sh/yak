// The credit watch: once a day this box reads what Google Cloud's billing
// export says our credit has paid (@yaks/vertex-ai/billing) and writes the
// figures to yaks.app's directory as `credit_reading`, which the admin's
// Spending page shows. The key that reads billing stays in this box's vault.
// Where the credit would run out before it ends, it knocks at `project`, at
// most once a month.
import type { Bundle, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { Host } from '@yaks/host'
import {
  billedPool,
  creditPools,
  type CreditReading,
  shortfall,
} from '@yaks/billing/provider-credits'
import { ADMIN } from '@yaks/platform/bots'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Charge, creditUse, exported } from '@yaks/vertex-ai/billing'
import { account } from './account.ts'
import { storeApply } from './api.ts'

export type CreditOptions = {
  /** a service account's JSON key that may query the export, a
   * `{"secret": …}` in the config */
  key?: string
  /** the billing export, as `project.dataset.table` */
  table?: string
  /** the project whose operator is told the credit would run out early */
  project?: string
}

/** Where the watch reads and writes: the box's own ({@link creditDoors}), or
 * a test's. */
export type CreditDoors = {
  charges: (since: string) => Promise<Charge[]>
  keep: (reading: CreditReading) => Promise<unknown>
}

let PROVIDER = 'google-cloud'

/** The export and the directory, or nothing where no export is configured. */
export let creditDoors = (
  host: Pick<Host, 'graph' | 'vault' | 'config' | 'observed'>,
  options: CreditOptions = {},
): CreditDoors | undefined => {
  let { table } = options
  if (!table) return undefined
  return {
    charges: (since) => {
      let { key } = options
      if (!key) throw new Error("the billing export's key is not in the vault")
      return exported(key, table, since, fetch, { observe: host.observed })
    },
    keep: async (reading) =>
      await storeApply(
        (await account(host)(ADMIN)).bearer,
        PLATFORM_STORE,
        [{ credit_reading: reading } as unknown as Bundle],
      ),
  }
}

/** One day's look: the reading kept, and the warning it earns. */
export let lookCredits = async (
  g: Graph,
  doors: CreditDoors,
  now: number,
  project?: string,
): Promise<CreditReading | undefined> => {
  let pool = creditPools().find((p) => p.billed == PROVIDER)
  if (!pool?.issuedOn) return undefined
  let use = creditUse(await doors.charges(pool.issuedOn))
  if (!use) return undefined
  let reading = { provider: PROVIDER, ...use }
  await doors.keep(reading)
  let today = new Date(now).toISOString().slice(0, 10)
  let said = shortfall(billedPool(pool, [reading]), today)
  if (!said || !project) return reading
  let eid = identityEid('credit_warning', [PROVIDER, today.slice(0, 7)])
  if ((await g.get([eid], ['doc'])).some((row) => row.doc)) return reading
  let target = (await g.address([project])).get(project) ?? project
  await g.apply([{
    entity: { eid },
    knock: { target },
    doc: {
      title: '',
      body:
        `${pool.name} credit: ${said} It has paid $${use.used} of $${pool.amount}, lately $${use.rate} a day. The costs by service are on ` +
        '[Admin Spending](https://yaks.app/admin/spending).',
    },
  }])
  return reading
}
