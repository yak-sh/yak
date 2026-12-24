import type { VocabDoc } from '@yaks/vocab'
import browsers from './vocab.json' with {
  type: 'json',
}

/** The tools that open and drive a browser signed in for a space. */
export let docs: VocabDoc[] = [browsers as VocabDoc]
