// The component and tool declarations, and nothing else: the module a server
// imports at `@yaks/draw/vocab`. It reaches no storage and no runtime.

import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** `drawing{prompt, model, quality, size, file, mock}` and the `image_draw`
 * tool, in the form `loadVocab` accepts. */
export let drawDoc: VocabDoc = doc as VocabDoc

/** What this package is: its manifest's description. */
export let description: string = manifest.description

/** Every document this package declares. */
export let docs: VocabDoc[] = [drawDoc]
