/** Match a search box's words against text already in memory. @module */
import { named, split, term } from './term.ts'

type Fields = (string | undefined)[]

export type Terms = {
  words: string[]
  /** Phrase, every word, some words or no match, in that order. */
  rank: (...values: Fields) => number
  matches: (...values: Fields) => boolean
}

// Pad each field separately so a phrase cannot straddle two fields.
let tokens = (text: string) =>
  ' ' + (text.match(/[\p{L}\p{N}]+/gu) ?? []).join(' ') + ' '

/** A quoted run requires whole successive words. Ranked search can fill
 * remaining places with partial matches for an unquoted query. */
export let prepare = (query: string): Terms => {
  let q = query.trim().toLowerCase()
  let parts = split(q).flatMap((raw) => {
    let word = named(raw)
    return word ? [{ word, quoted: raw.startsWith('"') }] : []
  })
  let words = parts.map((t) => t.word)
  let phrase = tokens(words.join(' '))
  let quoted = parts.some((t) => t.quoted)
  let needles = parts.map(({ word, quoted }) => {
    let run = tokens(word)
    return !quoted && term(word).endsWith('*') ? run.trimEnd() : run
  })
  let rank = (...values: Fields) => {
    if (!q) return 0
    if (!words.length) return 3
    let fields = values.map((v) => v?.toLowerCase() ?? '')
    // Keep substring matching for a single fragment, including punctuation.
    if (!quoted && words.length == 1) {
      return fields.some((s) => s.includes(words[0])) ? 0 : 3
    }
    let runs = fields.map(tokens)
    if (phrase.length > 2 && runs.some((r) => r.includes(phrase))) return 0
    let hits = needles.filter((needle, i) =>
      needle.trim()
        ? runs.some((s) => s.includes(needle))
        : fields.some((s) => s.includes(words[i]))
    )
    if (hits.length == words.length) return 1
    return hits.length && !quoted ? 2 : 3
  }
  return { words, rank, matches: (...fields: Fields) => rank(...fields) < 2 }
}
