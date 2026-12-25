// The declarations of the tools that work on whole stores, plugin
// `@yaks/store`'s: one app attached to another's store, one merged into another,
// and a store inspected, traced and its kept writes and failed runs retried.
import type { VocabDoc } from '@yaks/vocab'
import storesJson from './vocab/store-tools.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [storesJson as VocabDoc]
