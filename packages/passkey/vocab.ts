// The passkey word a person's passkeys are kept in.
import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** The passkey declaration. */
export let passkeyDoc: VocabDoc = doc as VocabDoc

/** The package description from its manifest. */
export let description: string = manifest.description

/** Every vocabulary document this package declares. */
export let docs: VocabDoc[] = [passkeyDoc]
