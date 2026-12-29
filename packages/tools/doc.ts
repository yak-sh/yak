// The documents of ./vocab.json, apart from the SQL ./vocab.ts gives a store.
import { pick, type VocabDoc } from '@yaks/vocab/runtime'
import doc from './vocab.json' with { type: 'json' }
export const toolsDoc: VocabDoc = doc
/** Invocation records; compose with toolDoc or an existing tool declaration. */
export const callDoc: VocabDoc = pick(
  doc,
  Object.keys(doc.$defs).filter((name) => name != 'tool'),
)
export const toolDoc: VocabDoc = pick(doc, ['tool'])
