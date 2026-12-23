// The tools of ./listed-tools.ts, declared apart from ./vocab.ts: a host lists
// them only while a directory still lists their names.
import type { VocabDoc } from '@yaks/vocab'
import doc from './listed.vocab.json' with { type: 'json' }

/** The declarations of ./listed-tools.ts. */
export let docs: VocabDoc[] = [doc as VocabDoc]
