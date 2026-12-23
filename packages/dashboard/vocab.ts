// The component declarations, and nothing else: what a server or a browser page
// imports at `@yaks/dashboard/vocab`.

import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** `updateCard{space, rank, update}`, in the form `loadVocab` accepts. */
export let updateWords: VocabDoc = doc as VocabDoc

/** What this package is: its manifest's description, which a host stamps on
 * each document here. */
export let description: string = manifest.description

/** Every document this package declares. */
export let docs: VocabDoc[] = [updateWords]
