// The one-line description each command group carries. A document's `nouns`
// names a noun its tools are typed under (`task` in `task new`) and says what
// the group is for. A page draws the group as that line and lists its verbs
// only on the group's own page. Two documents describing one noun differently
// are refused, as a kind declared twice is.
import type { VocabDoc } from './types.ts'

/** Every noun's description across the documents, by noun. */
export let nounsIn = (docs: readonly VocabDoc[]): Record<string, string> => {
  let out: Record<string, string> = {}
  for (let doc of docs) {
    for (let [noun, said] of Object.entries(doc.nouns ?? {})) {
      if (Object.hasOwn(out, noun) && out[noun] !== said) {
        throw new Error(`noun '${noun}' is described twice`)
      }
      out[noun] = said
    }
  }
  return out
}
