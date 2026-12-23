// The tools that work across a person's spaces, declared apart from ./vocab.ts:
// a host lists them only where it lends their reach (./reach.ts).
import type { VocabDoc } from '@yaks/vocab'
import listed from './listed.vocab.json' with { type: 'json' }
import doc from './space.vocab.json' with { type: 'json' }

/** The declarations of ./space-tools.ts. */
export let docs: VocabDoc[] = [doc as VocabDoc, listed as VocabDoc]
