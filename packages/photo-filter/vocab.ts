// The photo_filter word an app's photo rows wear.
import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** The photo_filter declaration. */
export let photoFilterDoc: VocabDoc = doc as VocabDoc

/** The package description from its manifest. */
export let description: string = manifest.description

/** Every vocabulary document this package declares. */
export let docs: VocabDoc[] = [photoFilterDoc]
