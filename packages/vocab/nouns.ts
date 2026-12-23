// The one-line description each command group carries. A document's `nouns`
// names a noun its tools are typed under (`task` in `task new`) and says what
// the group is for. A page draws the group as that line and lists its verbs
// only on the group's own page. Two documents describing one noun differently
// are refused, as a kind declared twice is: thrown, or, where the caller passes
// `onConflict`, reported and left out, so every other line still shows.
import type { VocabDoc } from './types.ts'

/** Every noun's description across the documents, by noun. */
export let nounsIn = (
  docs: readonly VocabDoc[],
  onConflict?: (error: Error) => void,
): Record<string, string> => {
  let out: Record<string, string> = {}
  let refused = new Set<string>()
  for (let doc of docs) {
    for (let [noun, said] of Object.entries(doc.nouns ?? {})) {
      if (refused.has(noun)) continue
      if (Object.hasOwn(out, noun) && out[noun] !== said) {
        let error = new Error(`noun '${noun}' is described twice`)
        if (!onConflict) throw error
        onConflict(error)
        delete out[noun]
        refused.add(noun)
        continue
      }
      out[noun] = said
    }
  }
  return out
}
