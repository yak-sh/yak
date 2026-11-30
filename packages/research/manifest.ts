import type { VocabDoc } from '@yaks/vocab'
import { researchDoc } from './vocab.ts'

/** Release the shared words as app declarations, with the app's own commands
 * and vocabulary identity. In a linked installation the record app owns the
 * commands. The History page sends writes to that same store. */
export let manifest = (tools = true): VocabDoc => ({
  ...tools ? {} : { tools: false },
  $defs: JSON.parse(
    JSON.stringify(
      researchDoc.$defs,
      (key, value) => key == '$id' ? undefined : value,
    ),
  ),
})
