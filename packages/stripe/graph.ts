// The `@yaks/stripe/graph` facet: Stripe as the payment provider it lends its
// host, named `stripe` (@yaks/host/payments). The config passes it its key,
// its clock, the prices it sells (./plans.ts `Options`) and its doors'
// signing secrets (./doors.ts `Options`), each read at its use, so a key set
// after start-up is used by the next call. How Stripe fares is told to the
// observer in the options, or else to the host's own.
import type { Host } from '@yaks/host'
import type { Payments } from '@yaks/host/payments'
import { doors, type Options } from './doors.ts'
import { plans } from './plans.ts'
import { shops } from './shops.ts'

// The options, still read as they are accessed, with the host's observer
// where they name none.
let heard = (host: Pick<Host, 'observed'>, options: Options): Options =>
  Object.create(options, {
    observe: { get: () => options.observe ?? host.observed },
  })

export let payments = (
  host: Pick<Host, 'observed'>,
  options: Options,
): Record<string, Payments> => {
  let at = heard(host, options)
  return {
    stripe: {
      name: 'Stripe',
      plans: plans(at),
      shops: shops(at),
      doors: doors(at),
    },
  }
}
