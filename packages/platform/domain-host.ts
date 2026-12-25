/**
 * What this platform lends @yaks/domains, which reads none of its plans,
 * addresses or rows itself: what a plan covers of a renewal, where a space's
 * domain pages link to, and what becomes of a bought domain when its space is
 * erased.
 *
 * ```ts
 * import { domainHost } from '@yaks/platform/domain-host'
 * import { equal } from '@yaks/testing'
 *
 * equal(domainHost('ada').domains.includes('ada'), true)
 * ```
 *
 * @module
 */
import type { Lent } from '@yaks/domains/erasure'
import type { DomainHost } from '@yaks/domains/pages'
import type { Crediting, Renewing } from '@yaks/domains/renewing'
import type { Space } from './directory-types.ts'
import { type Host, replyTo, spaceHost } from './host.ts'
import { platformSpace } from './names.ts'
import {
  ceilings,
  DOMAIN_RENEWAL,
  domainCredit,
  paid,
  planTier,
} from './plans.ts'
import { chatPath, managePath } from './routes.ts'

/** What a plan covers of a domain's renewal (@yaks/domains/renewing
 * `Crediting`). */
export let planCredit: Crediting['credit'] = (space, per, now) =>
  domainCredit(planTier(space.plan, now), per)

/** What renewing a domain reads of the platform's plans and addresses, beside
 * the registrar and the Operator its host reaches. */
export let renewalHost: Pick<
  Renewing,
  'credit' | 'plusCredit' | 'domainsPath'
> = {
  credit: planCredit,
  plusCredit: domainCredit('plus', 'year'),
  domainsPath: (slug) => managePath('domains', slug),
}

/** Where the domain pages of the space at `slug` link to, and what its plans
 * say of renewal (@yaks/domains/pages `DomainHost`). */
export let domainHost = (slug: string): DomainHost => ({
  domains: managePath('domains', slug),
  billing: managePath('billing', slug),
  operator: managePath('operator', slug),
  chat: chatPath(slug),
  renewalTerms: DOMAIN_RENEWAL,
})

/** Which of a person's spaces may take a domain kept for them
 * (@yaks/domains/erasure `home`). */
export let keeping: Pick<Lent<Space>, 'platform' | 'paid'> = {
  platform: platformSpace,
  paid: (space) => paid(space.tier),
}

/** What an owner is told of a bought domain says of the platform's spaces and
 * addresses. */
export let erasureHost = (env: Host = {}): Lent<Space> => ({
  ...keeping,
  serves: (space) => ceilings(space.tier, space)?.domains !== 0,
  spaceHost: (slug) => spaceHost(env, slug),
  replyTo: replyTo(env),
})
