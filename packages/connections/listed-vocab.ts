// The declarations of ./listed-tools.ts.
//
// TODO: delete this file with it at the next directory listing.
import type { VocabDoc } from '@yaks/vocab'
import listed from './listed.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [listed as VocabDoc]
