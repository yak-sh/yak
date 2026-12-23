// Bind the Worker's payment provider, directory, registrar and sign-in to the
// platform's billing (@yaks/platform/plan-billing, domain-billing).
import * as domain from '@yaks/platform/domain-billing'
import * as plan from '@yaks/platform/plan-billing'
import type { DomainBilling } from '@yaks/platform/billing-host'
import { registryOf, renewingAt } from './domains.ts'
import * as dirPart from './directory.ts'
import { directory, stamp } from './directory.ts'
import { bound, type Env } from './env.ts'
import { step } from '@yaks/platform/funnel-step'
import { keepName } from './names.ts'
import { heard } from './owner-news.ts'
import { sessionAt } from './session.ts'
import { meta } from './speaks.ts'

export let billingAt = (env: Env): DomainBilling => ({
  APEX: env.APEX,
  LOCAL_DEV: env.LOCAL_DEV,
  ...renewingAt(env),
  registry: () => registryOf(env),
  directory: () => directory(bound(env.DIRECTORY, dirPart.fetch, env)),
  stamp: (patch) => stamp(env, patch),
  // The platform session cookie, and nothing else. Deliberately not
  // identity.ts's `withAuth`, which also answers an agent's OAuth bearer: an
  // agent that cannot reach these doors cannot be talked into starting a
  // purchase (C-33033 on D-32751).
  buyer: async (req) => (await sessionAt(req, env))?.person ?? null,
  step: (name, req, about) => step(env, name, req, about),
  told: (people, of) => heard(env, people, of),
  named: (person, { name, email }) =>
    keepName(meta(env), person, name, 'stripe', { email }),
  billedAt: async (person, address) =>
    (await import('./located.ts')).billedTo(env, person, address),
})

let at =
  <A extends unknown[], R>(run: (host: DomainBilling, ...args: A) => R) =>
  (env: Env, ...args: A): R => run(billingAt(env), ...args)

export let checkout = at(plan.checkout)
export let portal = at(plan.portal)
export let invoice = at(plan.invoice)
export let invoicePlan = at(plan.invoicePlan)
export let setCap = at(plan.setCap)
export let setFilesExtra = at(plan.setFilesExtra)
export let bill = at(plan.bill)
export let granted = at(plan.granted)
export let buyDomain = at(domain.buyDomain)
export let renewDomain = at(domain.renewDomain)
export let fetch = (req: Request, env: Env): Promise<Response> =>
  plan.billingDoor(req, billingAt(env))
