// Lend the doors a platform owner sets a space's terms at (@yaks/billing
// `owner-doors`, `budget-door`) this Worker's directory, sign-in and billing.
import { budgetDoor } from '@yaks/billing/budget-door'
import { compDoor } from '@yaks/billing/comp-door'
import { freeSpacesDoor } from '@yaks/billing/free-spaces-door'
import { inviteCreditDoor } from '@yaks/billing/invite-credit-door'
import type { OwnerDoors } from '@yaks/billing/owner-doors'
import { planDoor } from '@yaks/billing/plan-door'
import { adminWho } from './asking.ts'
import { billingAt } from './billing.ts'
import { directory, fetch, stamp } from './directory.ts'
import { bound, type Env } from './env.ts'

let ownerAt = (env: Env): OwnerDoors => ({
  ...billingAt(env),
  directory: () => directory(bound(env.DIRECTORY, fetch, env)),
  who: (req, role) => adminWho(env, req, role),
  write: (mutation, by) => stamp(env, mutation, { actor: { by } }),
})

let at =
  (door: (req: Request, host: OwnerDoors) => Promise<Response>) =>
  (req: Request, env: Env): Promise<Response> => door(req, ownerAt(env))

export let plan = at(planDoor)
export let comp = at(compDoor)
export let freeSpaces = at(freeSpacesDoor)
export let inviteCredit = at(inviteCreditDoor)
export let budget = (req: Request, env: Env): Promise<Response> => {
  let { directory, who, write } = ownerAt(env)
  return budgetDoor(req, {
    directory,
    who,
    now: () => new Date(env.CLOCK?.now() ?? Date.now()),
    write: (eid, bundle, by) =>
      write({ entities: [{ entity: { eid }, ...bundle }] }, by),
  })
}
