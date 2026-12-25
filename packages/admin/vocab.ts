// The declarations, and nothing else: the module a host imports at
// `@yaks/admin/vocab`. Its words are the `admin` verbs, the deploy catch-up's
// `rebuilt` and `deployed` marks, the platform's `admin_action` records and
// public work titles for bot.yak.sh.

import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import { hostedDoc } from './hosted-vocab.ts'
import manifest from './package.json' with { type: 'json' }

/** The admin tools and their records. */
export let adminDoc: VocabDoc = {
  ...doc as VocabDoc,
  nouns: hostedDoc.nouns,
  $defs: { ...(doc as VocabDoc).$defs, ...hostedDoc.$defs },
}

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export let description: string = manifest.description

/** Every document this plugin declares. */
export let docs: VocabDoc[] = [adminDoc]
