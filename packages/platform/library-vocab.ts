// The library tools' declarations, plugin `yak/library`'s.
import type { VocabDoc } from '@yaks/vocab'
import { aimed } from './aim.ts'
import libraryJson from './vocab/library.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [aimed(libraryJson as VocabDoc)]
