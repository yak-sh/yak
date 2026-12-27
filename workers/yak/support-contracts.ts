// Support contracts (@yaks/selling/support-contract-door), over this Worker's
// directory, sign-in, billing and Operators.
import * as contracts from '@yaks/selling/support-contract-door'
import { page } from '@yaks/site/document'
import { nothingHere } from '@yaks/site/status-pages'
import { adminWho } from './asking.ts'
import { invoicePlan } from './billing.ts'
import { storeSupport } from './build-door.ts'
import { directoryOf, stamp } from './directory.ts'
import type { Env } from './env.ts'
import { nameOf } from './names.ts'
import { plans } from './payments.ts'
import { sessionAt } from './session.ts'
import { meta } from './speaks.ts'
import { admin } from './tool.ts'

let contractsAt = (env: Env): contracts.ContractHost => ({
  APEX: env.APEX,
  LOCAL_DEV: env.LOCAL_DEV,
  CLOCK: env.CLOCK,
  directory: () => directoryOf(env.STORE),
  query: (q, opts) => meta(env).query(q, opts),
  stamp: (row, by, via) =>
    stamp(env, { entities: [row] }, { actor: { by, via } }),
  plans: () => plans(env),
  invoice: (dir, space, provider, to, item) =>
    invoicePlan(env, dir, space, provider, to, to.email, item),
  nameOf,
  admin: (dir, person) => admin({ dir, person }),
  session: (req) => sessionAt(req, env),
  adminWho: (req, roleOf) => adminWho(env, req, roleOf),
  request: (space, who, ask) => storeSupport(env, space, who, ask),
  nothingHere: () => nothingHere(env),
  refused: (lead) =>
    page(env, { title: 'Support contract', lead, status: 400 }),
})

let at = <A extends unknown[], R>(
  run: (host: contracts.ContractHost, ...args: A) => R,
) =>
(env: Env, ...args: A): R => run(contractsAt(env), ...args)

export let todayOf = at(contracts.todayOf)
export let supportFor = at(contracts.supportFor)
export let allSupport = at(contracts.allSupport)
export let setupWaiting = at(contracts.setupWaiting)
export let supportDoor = (req: Request, env: Env) =>
  contracts.supportDoor(req, contractsAt(env))
