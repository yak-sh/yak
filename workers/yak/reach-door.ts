// The page graph's door (@yaks/operator/page-graph-door), over this Worker's
// stores, directory, payments and connections.
import { pageDoors } from '@yaks/operator/page-graph-door'
import { DIRECTORY } from '@yaks/platform/names'
import { accountApply } from './account-writes.ts'
import { agentsIn, disconnected } from './agent-rows.ts'
import { reachWrite } from './agent.ts'
import { repairStatus } from './app-errors.ts'
import { builderOf, settingsAt, storeApply, storeQuery } from './build-door.ts'
import { making, watchMaking } from './canvas-read.ts'
import { connecting, connectionsRow } from './connections.ts'
import { inReach } from './declared.ts'
import { directoryAt } from './directory.ts'
import { type Env } from './env.ts'
import { listsOf } from './operator-lists.ts'
import { choicesFor } from './operator-settings.ts'
import { paymentApply, paymentRead } from './payment-reads.ts'
import { shareDonationAccount } from './payments.ts'
import { peopleApply } from './people-writes.ts'
import { read, watch } from './reach.ts'
import { reachedApply } from './reached-writes.ts'
import { personRows, visitDay, visitsRows } from './side.ts'
import {
  accountDomainRows,
  offersFor,
  spaceApply,
  spaceRows,
  suggestedRows,
} from './space-pages.ts'
import { meta, storeOf } from './speaks.ts'
import { inAppRows } from './tool.ts'
import { updatesDesk } from './updates.ts'

export { WHO } from '@yaks/operator/page-graph-socket'

export let { reachDoor, pageGraph } = pageDoors<Env>({
  repairStatus,
  agentsIn,
  disconnected,
  paymentApply,
  paymentRead,
  shareDonationAccount,
  making,
  watchMaking,
  personRows,
  visitDay,
  visitsRows,
  offersFor,
  spaceApply,
  spaceRows,
  accountDomainRows,
  suggestedRows,
  inReach,
  builderOf,
  settingsAt,
  storeApply,
  storeQuery,
  choicesFor,
  read,
  watch,
  reachWrite,
  inAppRows,
  updatesDesk,
  reachedApply,
  accountApply,
  peopleApply,
  connecting,
  connectionsRow,
  listsOf,
  directoryAt: (env) => directoryAt(env, env),
  directoryDoor: (env) => meta(env).door ?? storeOf(env.STORE, DIRECTORY),
  draftActing: async (ctx, req) =>
    (await import('./app-draft-door.ts')).draftActing(ctx, req),
})
