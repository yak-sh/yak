// The print components, and nothing else: the module a store or a page
// imports at `@yaks/print/vocab`. It reaches no storage and no runtime.

import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import rules from './rules.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** The print vocabulary: a document, its preparation, quote, order, payment,
 * submission and receipt, the seller's review and the app's print settings
 * (`print_service`). A store that names @yaks/print speaks them. */
export let printDoc: VocabDoc = doc as VocabDoc

/** The rules and scheduled commands an app that prints declares in its own
 * vocab.json: the steps that prepare a document, price a quote and carry a
 * paid order to the printer, at its worker's `/service/<step>`, and the
 * rules that start and stop them. */
export let printRules: VocabDoc = rules as VocabDoc

/** What this package is: its manifest's description. */
export let description: string = manifest.description

/** Every document this package lends a store. */
export let docs: VocabDoc[] = [printDoc]
