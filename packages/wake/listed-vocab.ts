// The tool of ./listed-tools.ts, declared apart from ./vocab.ts: only a host
// that published the older name composes it.
import type { VocabDoc } from '@yaks/vocab'
import doc from './listed.vocab.json' with { type: 'json' }

/** The declaration of ./listed-tools.ts. */
export let docs: VocabDoc[] = [doc as VocabDoc]
