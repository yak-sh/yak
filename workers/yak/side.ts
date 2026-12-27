// What a person's pages draw (@yaks/operator/person-rows), over this Worker's
// gallery, analytics, payments, domains and connections.
import { standing } from '@yaks/gallery/gallery-review'
import { pilled } from '@yaks/gallery/reputation-view'
import { personReads } from '@yaks/operator/person-rows'
import { appRoleRows } from './directory.ts'
import type { Env } from './env.ts'
import { paymentRows } from './payment-reads.ts'
import { provider } from './payments.ts'
import { invitation } from './referral.ts'
import { updatesDesk } from './updates.ts'
import { visitDayRows, visitRows } from './views.ts'

export let {
  personRows,
  connectionResults,
  visitsRows,
  visitDay,
  dashboardApps,
  listedApps,
} = personReads<Env>({
  gallery: (app) => pilled(standing(app)),
  invitation: (...asked) => invitation(...asked),
  ownLinks: async (...asked) => (await import('./chat.ts')).ownLinks(...asked),
  connectionsRow: async (...asked) =>
    (await import('./connections.ts')).connectionsRow(...asked),
  updatesDesk: (...asked) => updatesDesk(...asked),
  paymentRows: (...asked) => paymentRows(...asked),
  provider,
  pointings: async (env, dir, space, eids, recall) => {
    let { pointings, zonedOf } = await import('./domains.ts')
    let zoned = await zonedOf(env, dir, space, recall)
    return pointings(env, dir, space, eids, zoned, recall)
  },
  appRoleRows: (...asked) => appRoleRows(...asked),
  visitRows: (...asked) => visitRows(...asked),
  visitDayRows: (...asked) => visitDayRows(...asked),
})
