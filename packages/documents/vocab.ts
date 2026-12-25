// The `@yaks/documents/vocab` facet: the library tools' declarations.
import type { VocabDoc } from '@yaks/vocab'
import libraryJson from './vocab/library.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [libraryJson as VocabDoc]
