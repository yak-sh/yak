// The registration: what @yaks/blob adds to a component vocabulary, declared in
// JSON Schema's own extension form. `meta/blob.vocab.json` is the authored
// source (the keyword's schema and its prose); this module gives it a URI and
// wraps it in the shape `loadVocab(docs, [blobKeywords])` accepts.
//
// `store` and `address` sit on a property rather than a component, because what
// varies from application to application is which values are too big — or too
// repeated — to keep in the row. `archive` sits on a component: which deleted
// rows leave the database for a pack (@yaks/sqlite/archive). The schema language itself has no opinion about that; it
// only carries the keyword.

import type { Keywords } from '@yaks/vocab'
import doc from './meta/blob.vocab.json' with { type: 'json' }

/** The URI a vocabulary file lists under `$vocabulary` to use `store`,
 * `address` and `archive`. */
export let BLOB_URI = 'https://yak.sh/vocab/blob'

/**
 * The `store` and `address` keyword vocabulary, ready to register:
 * `loadVocab(docs, [blobKeywords])` carries each property's declaration onto
 * `v.prop(comp, prop).keywords.store`, which is where {@link bodies} reads
 * it.
 */
export let blobKeywords: Keywords = {
  uri: BLOB_URI,
  comp: ['archive'],
  prop: ['store', 'address'],
  doc,
}
