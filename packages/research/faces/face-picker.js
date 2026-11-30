// The graph's document search is not a name autocomplete: each typed word
// should match a name prefix, even when the surname is unfinished.
const collator = new Intl.Collator(undefined, { sensitivity: 'base' })
const fold = (s) =>
  String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
    .toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const words = (s) => fold(s).split(' ').filter(Boolean)

export function rankFaceNames(people, query, limit = 12) {
  const input = words(query)
  if (!input.length) return []
  const wanted = input.join(' ')
  const hardestFirst = [...input].sort((a, b) => b.length - a.length)
  const scored = []
  for (const person of people) {
    const full = fold([person.first, person.last].filter(Boolean).join(' '))
    const known = fold(person.known_as)
    const maiden = fold(person.maiden)
    const variants = new Set([
      full,
      known,
      ...[known, fold(person.first)].flatMap(
        (first) =>
          [fold(person.last), maiden].map((last) =>
            [first, last].filter(Boolean).join(' ')
          ),
      ),
    ])
    let best = -1
    for (const variant of variants) {
      if (!variant) continue
      const parts = variant.split(' ')
      // Match each term to a different token. The normal ordered case gets
      // ranked above skipped middle names and reversed Last, First lookups.
      if (input.length > parts.length) continue
      const used = new Set()
      if (
        !hardestFirst.every((word) => {
          const j = parts.findIndex((part, j) =>
            !used.has(j) && part.startsWith(word)
          )
          if (j < 0) return false
          used.add(j)
          return true
        })
      ) continue
      let cursor = 0
      for (const part of parts) {
        if (cursor < input.length && part.startsWith(input[cursor])) cursor++
      }
      const ordered = cursor === input.length
      const score = (variant === wanted
        ? 120
        : variant.startsWith(wanted)
        ? 95
        : ordered
        ? 72
        : 42) +
        (variant === full ? 4 : 0) - (parts.length - input.length)
      best = Math.max(best, score)
    }
    if (best >= 0) scored.push({ person, best, full })
  }
  return scored.sort((a, b) =>
    b.best - a.best || collator.compare(a.full, b.full) ||
    collator.compare(a.person.born ?? '', b.person.born ?? '') ||
    collator.compare(a.person.eid, b.person.eid)
  ).slice(0, limit).map(({ person }) => person)
}
