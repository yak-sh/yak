// The component declarations, and nothing else: the module a server or a
// browser page imports at `@yaks/reach/vocab`.

import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** The `moved` component, which an entity wears once another store holds it. */
export let reachDoc: VocabDoc = doc

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export let description: string = manifest.description

/** Every document this plugin declares. */
export let docs: VocabDoc[] = [reachDoc]
