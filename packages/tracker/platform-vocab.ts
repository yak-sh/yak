// What a platform's admin reads of its trackers, as tools of their own: the
// reads of ./vocab.ts's bug tools that name no box, and the errors report.
import type { VocabDoc } from '@yaks/vocab'
import doc from './platform.vocab.json' with { type: 'json' }

export let platformReadsDoc: VocabDoc = doc as VocabDoc

/** The vocab facet of the platform admin's tracker reads. */
export let docs: VocabDoc[] = [platformReadsDoc]
