// The library tools' declarations, plugin `yak/library`'s.
import type { VocabDoc } from '@yaks/vocab'
import libraryJson from './vocab/library.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [libraryJson as VocabDoc]
