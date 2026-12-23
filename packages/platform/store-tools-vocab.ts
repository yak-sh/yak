// The declarations of the tools that work on whole stores, plugin
// `yak/stores`'s: one app attached to another's store, and one merged into
// another.
import type { VocabDoc } from '@yaks/vocab'
import storesJson from './vocab/store-tools.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [storesJson as VocabDoc]
