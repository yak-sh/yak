// Bind the payment providers config.ts names, and this Worker's directory, to
// the platform's payment policy (@yaks/selling/payments).
import type { Payments, Plans, Shops } from '@yaks/host/payments'
import { type Borrow, lent } from '@yaks/host/lending'
import type { Crediting } from '@yaks/domains/renewing'
import { planCredit } from '@yaks/platform/domain-host'
import type { Provider } from '@yaks/connections/blockers'
import type { Space } from '@yaks/platform/directory-types'
import * as policy from '@yaks/selling/payments'
import { payments as config, sandboxPayments as sandbox } from './config.ts'
import { type Directory, directory, fetch } from './directory.ts'
import { bound, type Env } from './env.ts'
import { keyed } from './platform-keys.ts'
import { observer } from '@yaks/workerd/defects'
import { sharing } from '@yaks/workerd/shared'

// How the provider fares is told to the observer of whichever invocation asks.
let borrow: Borrow = async (env, kind, from) =>
  (await import('./lent.ts')).lent(env, kind, from, {
    get observe() {
      return observer()
    },
  })

// A provider reads its keys from the platform's connections first
// (platform-keys.ts), then from the Worker's secrets of the same names.
let lentAs = (from: typeof config): (env: object) => Promise<Payments> => {
  let lend = lent('payments', from, borrow, sharing)
  return async (env) => await lend(await keyed(env))
}

/** The payment provider config.ts `payments` lends as its `via`. */
export let payments: (env: object) => Promise<Payments> = lentAs(config)
export let sandboxPayments: (env: object) => Promise<Payments> = lentAs(sandbox)

/** The plans it sells a space. */
export let plans = async (env: object): Promise<Plans> =>
  (await payments(env)).plans

/** The shops a space sells through on an account of its own. */
export let shops = async (env: object): Promise<Shops> =>
  (await payments(env)).shops

/** The name a seller's row gives its provider (`seller{via}`). */
export let via = config.via

/** What the platform's payment policy takes of this Worker. */
export let payingAt = (env: Env) => ({
  APEX: env.APEX,
  LOCAL_DEV: env.LOCAL_DEV,
  via,
  sandboxAccount: env.STRIPE_SANDBOX_ACCOUNT,
  payments: () => payments(env),
  sandboxPayments: () => sandboxPayments(env),
  directory: () => directory(bound(env.DIRECTORY, fetch, env)),
})

/** What reading a plan's domain credit takes of it. */
export let creditingAt = (env: Env): Crediting => ({
  CLOCK: env.CLOCK,
  plans: () => plans(env),
  credit: planCredit,
})

export let shareDonationAccount = (
  env: Env,
  dir: Directory,
  lender: Space,
  owner: string,
  act: Parameters<typeof policy.shareDonationAccount>[4],
  headers?: Record<string, string>,
) =>
  policy.shareDonationAccount(payingAt(env), dir, lender, owner, act, headers)

/** What people call the provider. */
export let providerTitle = config.title

/** What people call the provider and its bank debits, and where a seller
 * turns those on. */
export let provider: Provider = {
  title: config.title,
  ...config.bankDebit ? { bankDebit: config.bankDebit } : {},
  ...config.methods ? { methods: config.methods } : {},
}
