import type { VocabDoc } from '@yaks/vocab'
import { researchDoc } from './vocab.ts'

/** Release the shared words as app declarations for each app's own store. */
export let manifest = (tools = true): VocabDoc => ({
  ...tools ? {} : { tools: false, local: true },
  $defs: JSON.parse(
    JSON.stringify(
      researchDoc.$defs,
      (key, value) => key == '$id' ? undefined : value,
    ),
  ),
})
