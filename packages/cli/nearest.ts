// The words a mistyped one was probably meant to be: what an error offers in
// place of the word nothing answers to.

// Edit distance where swapping two neighbouring letters is one edit, since
// that is the commonest slip of all (`secert`).
let distance = (a: string, b: string): number => {
  let before: number[] = []
  let last = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        last[j] + 1,
        row[j - 1] + 1,
        last[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1),
      )
      if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) {
        row[j] = Math.min(row[j], before[j - 2] + 1)
      }
    }
    before = last
    last = row
  }
  return last[b.length]
}

/**
 * The candidates a word was probably meant to be: those within two edits of
 * it, or that start with it, closest first and `n` at most. Candidates equally
 * close keep the order they were given in.
 *
 * ```ts
 * nearest('secert', ['session', 'secret', 'serve']) // ['secret']
 * nearest('sess', ['task', 'session']) // ['session']
 * ```
 */
export let nearest = (
  word: string,
  candidates: readonly string[],
  n = 3,
): string[] => {
  let typed = word.toLowerCase()
  if (!typed) return []
  return [...new Set(candidates)]
    .filter((c) => c && c != word)
    .map((c) => ({
      c,
      far: distance(typed, c.toLowerCase()),
      starts: c.toLowerCase().startsWith(typed),
    }))
    // Two edits of a two-letter word reach every other two-letter word.
    .filter(({ far, starts }) => starts || far <= 2 && far < typed.length)
    .sort((a, b) => a.far - b.far)
    .slice(0, n)
    .map(({ c }) => c)
}
