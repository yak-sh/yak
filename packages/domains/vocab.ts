// The component declarations, and nothing else: the module a server or a
// browser page imports at `@yaks/domains/vocab`. It reaches no storage and no
// runtime.

import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** The domains vocabulary: `domain_order{name, space, serves, checkout,
 * cents, live}`, its marks `domain_registered{at, expires}`,
 * `domain_refused{at, why}` and `domain_refunded{at, refund}`,
 * `domain_unplaced{person, at}` for an order whose space was erased, the
 * effects `register_domain`, `place_domains` and `renew_domains`, and `domain_zone{name, space,
 * account, provider, records, switched, confirmed, signed, unsigned}`, the zone yaks.app made for a space's
 * domain. */
export let domainsDoc: VocabDoc = doc as VocabDoc

/** What this package is: its manifest's description. */
export let description: string = manifest.description

/** Every document this package declares. */
export let docs: VocabDoc[] = [domainsDoc]
