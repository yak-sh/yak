// The `@yaks/gallery/vocab` facet: the publishing and gallery tools' words.
import type { VocabDoc } from '@yaks/vocab'
import raw from './vocab.json' with { type: 'json' }

/** The publishing and gallery tools. */
export let docs: VocabDoc[] = [raw as VocabDoc]
