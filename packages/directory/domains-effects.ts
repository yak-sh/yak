// The directory's effects for the domains its spaces buy and connect
// (@yaks/domains/vocab). The work needs the registrar's, the zones' and the
// payments' keys, so the host does it where those are and a run only asks.
// Any may run twice: a registration is read before one is asked for, a refund
// is keyed by its checkout, and the rest set what already stands.
import { type Handlers, patient } from '@yaks/effects'
import type { Eid } from '@yaks/graph'
import { unheard } from '@yaks/graph/errors'
import { asked, type Ended } from '@yaks/workerd/ended'

/** Each effect a host does for its domains. */
export let DOMAIN_EFFECTS = [
  'register_domain',
  'place_domains',
  'renew_domains',
  'renew_transferred_domain',
  'renew_domain_order',
  'keep_domain_zones',
  'domain_renewals_due',
  'sweep_waiting_domains',
  'sweep_live_domains',
] as const

/** One of {@link DOMAIN_EFFECTS}. */
export type DomainEffect = typeof DOMAIN_EFFECTS[number]

/** The work a host does for its domains. */
export type Domains = {
  /** do what `effect` owes the entity `eid` */
  domain(effect: DomainEffect, eid: Eid): Promise<Ended>
}

/** What a host lends these effects. */
export type Lent = { domains?: Domains }

/** The effects of a directory whose host keeps its domains. */
export let effects = (_host: unknown, { domains }: Lent = {}): Handlers =>
  domains
    ? Object.fromEntries(DOMAIN_EFFECTS.map((name) => [
      name,
      patient(async ({ entity }, _tx, _write, attempt) => {
        try {
          await asked(() => domains.domain(name, entity.eid))
        } catch (error) {
          // Work that says when to try again is tried until it ends.
          if ((error as { retry?: unknown }).retry) await attempt?.progressed()
          throw error
        }
      }, unheard),
    ]))
    : {}
