// The component declarations, and nothing else: the module a server or a
// browser page imports at `@yaks/provenance/vocab`. It reaches no storage and no
// runtime, so a browser tab loading this vocabulary loads nothing else.

import type { Keywords, Vocab, VocabDoc } from '@yaks/vocab'
import type { Derived } from '@yaks/sql/core'
import { turnKeywords } from './keywords.ts'
import { writers } from './writers.ts'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** `created{at, by, via}` and `updated{at, by, via}`, in the form `loadVocab`
 * accepts, alongside the optional `authorship{fields}` value attribution. */
export let provenanceDoc: VocabDoc = doc as VocabDoc

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export let description: string = manifest.description

/** Every document this plugin declares. */
export let docs: VocabDoc[] = [provenanceDoc]

/** The JSON Schema keywords a property a model's turn fills declares. */
export let keywords: Keywords[] = [turnKeywords]

/** `authorship.writers`, read out of the spans a row keeps. */
export let derived = (vocab: Vocab): Derived =>
  vocab.prop('authorship', 'writers') ? writers : {}
