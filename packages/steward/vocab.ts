// The component and tool declarations alone, so a browser page or a server that
// loads this vocabulary loads nothing else.

import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }

/** The admin request vocabulary, in the form `loadVocab` accepts. */
export let stewardDoc: VocabDoc = doc as VocabDoc

/** Every document this plugin declares. */
export let docs: VocabDoc[] = [stewardDoc]
